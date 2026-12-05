import { z } from 'zod';
import {
  SalesFeedSchema,
  type AiosConfig,
  type FeedsSnapshot,
  type InvestorSnapshot,
  type SalesSnapshot,
} from './schemas';

/**
 * Live numbers from two of the owner's apps, read without uploads:
 *
 * - Investing: the Investor Council's own API (GET /api/account and
 *   /api/positions). AIOS holds no brokerage keys; the API already has them.
 * - Sales: AutoInherit's private sales link. The link carries a token, so it
 *   lives in an env var and is never logged, shown or put in a tool's args.
 *
 * Both are read-only GETs with short timeouts and never send credentials of
 * AIOS's own.
 */

type Fetch = typeof fetch;
type EnvLike = Record<string, string | undefined>;

const finite = z.number().finite();
const AccountSchema = z.object({ equity: finite, last_equity: finite, cash: finite, day_pl: finite, day_pl_pct: finite });
const PositionsSchema = z.array(
  z.object({ symbol: z.string(), market_value: finite, unrealized_pl: finite, unrealized_plpc: finite, change_today: finite }).passthrough(),
);

function failure(error: unknown, what: string): string {
  if (error instanceof Error && error.name === 'TimeoutError') return `${what} timed out`;
  if (error instanceof z.ZodError) return `${what} answered in a shape I don't recognise`;
  if (error instanceof HttpError) return error.message;
  return `${what} isn't answering`;
}

class HttpError extends Error {}

async function getJson(fetchImpl: Fetch, url: string, timeoutMs: number, what: string): Promise<unknown> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' }, cache: 'no-store', redirect: 'error' });
  if (!response.ok) {
    await response.arrayBuffer().catch(() => undefined);
    throw new HttpError(response.status === 404 ? `${what} answered 404` : `${what} answered HTTP ${response.status}`);
  }
  return response.json();
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function readInvestorAccount(
  feed: NonNullable<AiosConfig['feeds']['investing']>,
  options: { fetch?: Fetch; timeoutMs?: number; now?: () => number } = {},
): Promise<InvestorSnapshot> {
  const fetchImpl = options.fetch ?? fetch;
  // The API asks the brokerage on every call, which can take a few seconds.
  const timeoutMs = options.timeoutMs ?? 6_000;
  const base = feed.url.replace(/\/$/, '');
  const empty: InvestorSnapshot = {
    project: feed.project, ok: false, checkedAt: (options.now ?? Date.now)(), equity: null, lastEquity: null, cash: null,
    dayPl: null, dayPlPct: null, startingEquity: feed.startingEquity, totalPl: null, totalPlPct: null, positions: [],
  };
  let account: z.infer<typeof AccountSchema>;
  try {
    account = AccountSchema.parse(await getJson(fetchImpl, `${base}/api/account`, timeoutMs, 'The Investor Council API'));
  } catch (error) {
    return { ...empty, detail: failure(error, 'The Investor Council API') };
  }
  // Positions are a nicety: the account numbers stand on their own.
  let positions: InvestorSnapshot['positions'] = [];
  try {
    positions = PositionsSchema.parse(await getJson(fetchImpl, `${base}/api/positions`, timeoutMs, 'The positions endpoint'))
      .map((p) => ({ symbol: p.symbol, marketValue: round2(p.market_value), unrealizedPl: round2(p.unrealized_pl), unrealizedPlPct: round2(p.unrealized_plpc), changeTodayPct: round2(p.change_today) }))
      .sort((a, b) => Math.abs(b.marketValue) - Math.abs(a.marketValue));
  } catch {
    positions = [];
  }
  const totalPl = account.equity - feed.startingEquity;
  return {
    ...empty,
    ok: true,
    equity: round2(account.equity),
    lastEquity: round2(account.last_equity),
    cash: round2(account.cash),
    dayPl: round2(account.day_pl),
    dayPlPct: Math.round(account.day_pl_pct * 1000) / 1000,
    totalPl: round2(totalPl),
    totalPlPct: Math.round((totalPl / feed.startingEquity) * 100_000) / 1000,
    positions,
  };
}

/** Only a AutoInherit sales link is accepted: https, or plain http on this machine for a dev server. */
export function isSalesFeedUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return false;
  if (url.username || url.password) return false;
  return /^\/api\/feeds\/[A-Za-z0-9_-]{43}\/sales\.json$/.test(url.pathname);
}

export async function readSalesFeed(
  feed: NonNullable<AiosConfig['feeds']['sales']>,
  env: EnvLike,
  options: { fetch?: Fetch; timeoutMs?: number; now?: () => number } = {},
): Promise<SalesSnapshot> {
  const checkedAt = (options.now ?? Date.now)();
  const url = env[feed.urlEnv]?.trim();
  if (!url) return { project: feed.project, ok: false, checkedAt, feed: null, detail: `No sales link yet: make one in the CRM's Team settings and set ${feed.urlEnv}` };
  if (!isSalesFeedUrl(url)) return { project: feed.project, ok: false, checkedAt, feed: null, detail: `${feed.urlEnv} isn't a AutoInherit sales link` };
  try {
    const body = SalesFeedSchema.parse(await getJson(options.fetch ?? fetch, url, options.timeoutMs ?? 8_000, 'The AutoInherit sales link'));
    return { project: feed.project, ok: true, checkedAt, feed: body };
  } catch (error) {
    const detail = failure(error, 'The AutoInherit sales link');
    return {
      project: feed.project, ok: false, checkedAt, feed: null,
      detail: detail.endsWith('404') ? 'The AutoInherit sales link was turned off or replaced; make a new one in the CRM' : detail,
    };
  }
}

/** A value behind a short cache, with concurrent reads sharing one request. */
class Cached<T> {
  private value: { at: number; data: T } | null = null;
  private inflight: Promise<T> | null = null;

  constructor(private readonly load: () => Promise<T>, private readonly ttlMs: number, private readonly now: () => number) {}

  get(force: boolean): Promise<T> {
    if (!force && this.value && this.now() - this.value.at < this.ttlMs) return Promise.resolve(this.value.data);
    if (this.inflight) return this.inflight;
    this.inflight = this.load()
      .then((data) => {
        this.value = { at: this.now(), data };
        return data;
      })
      .finally(() => {
        this.inflight = null;
      });
    return this.inflight;
  }
}

/** Both feeds behind a short cache, so the HUD, the brief and the watch routines share one read. */
export class FeedService {
  private readonly investingCache: Cached<InvestorSnapshot | null>;
  private readonly salesCache: Cached<SalesSnapshot | null>;

  constructor(
    private readonly config: AiosConfig,
    private readonly env: EnvLike = process.env,
    options: { fetch?: Fetch; cacheMs?: number; now?: () => number } = {},
  ) {
    const now = options.now ?? Date.now;
    const io = { ...(options.fetch ? { fetch: options.fetch } : {}), now };
    const { investing, sales } = config.feeds;
    const ttl = options.cacheMs ?? 60_000;
    this.investingCache = new Cached(async () => (investing ? readInvestorAccount(investing, io) : null), ttl, now);
    this.salesCache = new Cached(async () => (sales ? readSalesFeed(sales, env, io) : null), ttl, now);
  }

  get configured(): { investing: boolean; sales: boolean } {
    return { investing: Boolean(this.config.feeds.investing), sales: Boolean(this.config.feeds.sales) };
  }

  salesLinkSet(): boolean {
    const key = this.config.feeds.sales?.urlEnv;
    return Boolean(key && this.env[key]?.trim());
  }

  investing(force = false): Promise<InvestorSnapshot | null> {
    return this.investingCache.get(force);
  }

  sales(force = false): Promise<SalesSnapshot | null> {
    return this.salesCache.get(force);
  }

  async snapshot(force = false): Promise<FeedsSnapshot> {
    const [investing, sales] = await Promise.all([this.investing(force), this.sales(force)]);
    return { investing, sales };
  }
}
