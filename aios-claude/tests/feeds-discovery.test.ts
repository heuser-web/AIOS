import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { BrainEventSchema, createRuntime, parseIntent, type BrainEvent } from '@aios/agents';
import { salesInterrupts } from '../packages/agents/src/feed-routines';
import { feedsSentence, money, percent } from '../packages/agents/src/workers/feeds';
import {
  AiosConfigSchema,
  FeedService,
  PortfolioService,
  cursorAgentStats,
  discoverCursorProjects,
  encodeCursorProjectDir,
  isSalesFeedUrl,
  listCursorWorkspaces,
  loadConfig,
  readInvestorAccount,
  readSalesFeed,
  expandHome,
  type AiosConfig,
  type SalesFeed,
} from '@aios/portfolio';

const root = mkdtempSync(join(tmpdir(), 'aios-discovery-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function dir(...parts: string[]): string {
  const path = join(root, ...parts);
  mkdirSync(path, { recursive: true });
  return path;
}

function repo(...parts: string[]): string {
  const path = dir(...parts);
  mkdirSync(join(path, '.git'), { recursive: true });
  return path;
}

function workspace(userDir: string, hash: string, body: unknown, at?: Date): void {
  const ws = join(userDir, 'workspaceStorage', hash);
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(ws, 'workspace.json'), JSON.stringify(body));
  writeFileSync(join(ws, 'state.vscdb'), '');
  if (at) utimesSync(join(ws, 'state.vscdb'), at, at);
}

function config(over: Partial<AiosConfig> = {}): AiosConfig {
  return AiosConfigSchema.parse({
    projects: [{ id: 'configured', name: 'Configured', path: join(root, 'work', 'Configured'), tagline: 'x', accent: '#00F0FF' }],
    ...over,
  });
}

describe('Cursor workspaces', () => {
  it('reads opened folders, skips multi-root workspaces and keeps the latest open time per folder', () => {
    const userDir = dir('cursor-user');
    const one = dir('ws', 'Repo One');
    workspace(userDir, 'a', { folder: pathToFileURL(one).href }, new Date('2026-10-01T00:00:00Z'));
    workspace(userDir, 'b', { folder: pathToFileURL(one).href }, new Date('2026-10-16T00:00:00Z'));
    workspace(userDir, 'c', { workspace: 'file:///Users/x/agent-sessions.code-workspace' });
    workspace(userDir, 'd', { folder: 'vscode-remote://ssh-remote+box/home/x' });
    mkdirSync(join(userDir, 'workspaceStorage', 'broken'), { recursive: true });
    const list = listCursorWorkspaces(userDir);
    expect(list).toEqual([{ path: one, lastOpenedAt: Date.parse('2026-10-16T00:00:00Z') }]);
    expect(listCursorWorkspaces(join(root, 'nowhere'))).toEqual([]);
  });

  it("encodes folders the way Cursor names ~/.cursor/projects, and counts agent chats by name only", () => {
    expect(encodeCursorProjectDir('/Users/romansmac/GoMojo.../gomojo-beta')).toBe('Users-romansmac-GoMojo-gomojo-beta');
    expect(encodeCursorProjectDir('/Users/romansmac/Tag Data shared repo/TagData2.0')).toBe('Users-romansmac-Tag-Data-shared-repo-TagData2-0');
    const cursorHome = dir('dot-cursor');
    const project = '/Users/someone/My App';
    const transcripts = join(cursorHome, 'projects', encodeCursorProjectDir(project), 'agent-transcripts');
    mkdirSync(join(transcripts, 'chat-1'), { recursive: true });
    mkdirSync(join(transcripts, 'chat-2'), { recursive: true });
    writeFileSync(join(transcripts, 'notes.txt'), 'ignored');
    expect(cursorAgentStats(project, cursorHome).sessions).toBe(2);
    expect(cursorAgentStats('/Users/someone/Other', cursorHome)).toEqual({ sessions: 0, lastSessionAt: null });
  });
});

describe('project discovery', () => {
  const configured = repo('work', 'Configured');
  const insideConfigured = dir('work', 'Configured', 'packages', 'web');
  const container = dir('work', 'Clients');
  const alpha = repo('work', 'Clients', 'AlphaSite');
  const beta = repo('work', 'Clients', 'BetaApp');
  const betaSub = dir('work', 'Clients', 'BetaApp', 'frontend');
  const twinA = repo('work', 'Shared repo', 'TagData2.0');
  const twinB = repo('work', 'TagData2.0');
  const loose = dir('work', 'Notes folder');
  const skipped = repo('work', 'Private', 'Secret');
  writeFileSync(join(beta, 'package.json'), JSON.stringify({ description: 'Beta app for the Reno launch', dependencies: { next: '15', react: '19' } }));
  writeFileSync(join(alpha, 'README.md'), '# AlphaSite\n\n![badge](x.svg)\n\nA marketing site for the **Alpha** brand, built [with care](https://x).\n');
  mkdirSync(join(alpha, '.planning'), { recursive: true });
  writeFileSync(join(alpha, '.planning', 'STATE.md'), '---\nstatus: active\n---\n');

  const workspaces = [configured, insideConfigured, join(root, 'work'), container, alpha, beta, betaSub, twinA, twinB, loose, skipped, join(root, 'gone')].map((path) => ({ path, lastOpenedAt: 1 }));

  it('is off unless discovery.cursor is set', () => {
    expect(discoverCursorProjects(config(), { workspaces, systemExcludes: [] })).toEqual([]);
  });

  it('adds repos, skips configured projects, containers, subfolders, exclusions and missing folders', () => {
    const found = discoverCursorProjects(config({ discovery: { cursor: true, exclude: [join(root, 'work', 'Private')] } }), { workspaces, systemExcludes: [] });
    expect(found.map((p) => p.path).sort()).toEqual([alpha, beta, loose, twinA, twinB].sort());
    for (const p of found) {
      expect(p.source).toBe('cursor');
      expect(p.tests).toBeUndefined();
      expect(p.env).toBeUndefined();
    }
    const byPath = new Map(found.map((p) => [p.path, p]));
    expect(byPath.get(beta)).toMatchObject({ id: 'betaapp', name: 'BetaApp', tagline: 'Beta app for the Reno launch', stack: ['Next.js', 'React'], aliases: ['beta app'] });
    expect(byPath.get(alpha)).toMatchObject({ tagline: 'A marketing site for the Alpha brand, built with care.', docs: ['README.md', '.planning/STATE.md'], planning: ['.planning/STATE.md'] });
    // Same folder name twice: told apart by their parent, with unique ids.
    expect(byPath.get(twinA)?.name).toBe('TagData2.0 (Shared repo)');
    expect(byPath.get(twinB)?.name).toBe('TagData2.0 (work)');
    expect(new Set(found.map((p) => p.id)).size).toBe(found.length);
    expect(found.some((p) => p.id === 'configured')).toBe(false);
  });

  it('skips UTF-16 files and quote markers when it reads a tagline', () => {
    const wide = repo('work2', 'WideReadme');
    writeFileSync(join(wide, 'README.md'), Buffer.from('\uFEFF# Wide\n\nA project whose README was saved as UTF-16.\n', 'utf16le'));
    const quoted = repo('work2', 'Quoted');
    writeFileSync(join(quoted, 'README.md'), '# Quoted\n\n> Privacy-preserving identity verification\n> for the offline world.\n');
    const found = discoverCursorProjects(config({ discovery: { cursor: true, exclude: [] } }), { workspaces: [wide, quoted].map((path) => ({ path, lastOpenedAt: 1 })), systemExcludes: [] });
    expect(found.find((p) => p.path === wide)).toMatchObject({ tagline: 'Opened in Cursor', docs: [] });
    expect(found.find((p) => p.path === quoted)?.tagline).toBe('Privacy-preserving identity verification for the offline world.');
  });

  it('never takes an id a configured project already uses', () => {
    const cfg = config({ discovery: { cursor: true, exclude: [] } });
    const clash = AiosConfigSchema.parse({ ...cfg, projects: [...cfg.projects, { id: 'betaapp', name: 'Beta', path: join(root, 'elsewhere'), tagline: 'x', accent: '#000000' }] });
    const found = discoverCursorProjects(clash, { workspaces: [{ path: beta, lastOpenedAt: 1 }], systemExcludes: [] });
    expect(found[0]?.id).toBe('betaapp-2');
  });
});

type FakeRoutes = Record<string, { status?: number; body: unknown } | Error>;
function fakeFetch(routes: FakeRoutes, seen: Array<{ url: string; accept: string | null }> = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, accept: new Headers(init?.headers).get('accept') });
    const route = routes[url];
    if (!route) return new Response('Not found', { status: 404 });
    if (route instanceof Error) throw route;
    return new Response(JSON.stringify(route.body), { status: route.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

const investingFeed = { project: 'goinvesting', url: 'http://127.0.0.1:8080/', startingEquity: 100_000 };
const account = { portfolio_value: 118960.6, equity: 118960.6, last_equity: 118896.61, cash: 17303.75, buying_power: 353854.19, day_pl: 63.99, day_pl_pct: 0.0538 };
const positions = [
  { symbol: 'NVDA', qty: 10, side: 'long', market_value: 1800.5, unrealized_pl: 120.25, unrealized_plpc: 7.16, change_today: -1.2 },
  { symbol: 'AAPL', qty: 5, side: 'long', market_value: 4100, unrealized_pl: -30, unrealized_plpc: -0.73, change_today: 0.4 },
];

describe('investing feed', () => {
  it('reads equity and works out percent up since the start, asking for JSON', async () => {
    const seen: Array<{ url: string; accept: string | null }> = [];
    const inv = await readInvestorAccount(investingFeed, { fetch: fakeFetch({ 'http://127.0.0.1:8080/api/account': { body: account }, 'http://127.0.0.1:8080/api/positions': { body: positions } }, seen) });
    expect(inv).toMatchObject({ ok: true, equity: 118960.6, dayPl: 63.99, dayPlPct: 0.054, totalPl: 18960.6, totalPlPct: 18.961, startingEquity: 100_000 });
    expect(inv.positions.map((p) => p.symbol)).toEqual(['AAPL', 'NVDA']);
    // The Investor Council renders HTML for browsers; JSON must be asked for.
    expect(seen.every((s) => s.accept === 'application/json')).toBe(true);
  });

  it('keeps the account numbers when positions fail, and explains a dead API', async () => {
    const partial = await readInvestorAccount(investingFeed, { fetch: fakeFetch({ 'http://127.0.0.1:8080/api/account': { body: account }, 'http://127.0.0.1:8080/api/positions': { status: 500, body: {} } }) });
    expect(partial).toMatchObject({ ok: true, positions: [] });
    const down = await readInvestorAccount(investingFeed, { fetch: fakeFetch({ 'http://127.0.0.1:8080/api/account': new TypeError('fetch failed') }) });
    expect(down).toMatchObject({ ok: false, equity: null, detail: "The Investor Council API isn't answering" });
    const odd = await readInvestorAccount(investingFeed, { fetch: fakeFetch({ 'http://127.0.0.1:8080/api/account': { body: { equity: 'lots' } } }) });
    expect(odd.detail).toContain("shape I don't recognise");
  });
});

const TOKEN = 'A'.repeat(43);
const LINK = `https://autoinherit.example/api/feeds/${TOKEN}/sales.json`;

function salesFeed(over: Partial<SalesFeed> = {}): SalesFeed {
  return {
    version: 1,
    generatedAt: '2026-10-18T17:00:00.000Z',
    today: '2026-10-18',
    tz: 'America/Los_Angeles',
    member: 'Founder A',
    killCriterion: {
      deadline: '2026-12-14', startDate: '2026-10-08', daysLeft: 57,
      conversations: { total: 4, target: 20, attorneys: 3, advisors: 1, behindBy: 1, neededPerWeek: 2.25, recentPerWeek: 2, pace: '1 behind by Sunday' },
      pilot: { best: 2, target: 10, firms: [{ name: 'Northwind Estate Law', status: 'Day 3 of 30', clientsConnected: 2, targetClients: 10 }] },
      paying: { count: 0, target: 1, monthlyUsd: 0, firms: [] },
    },
    pipeline: { lead: 40, contacted: 12, conversation: 3, demo: 1, pilot: 1, paying: 0, parked: 2, lost: 1 },
    touches: { thisWeek: 9, total: 31 },
    mine: { weekStart: '2026-10-12', conversations: { done: 2, target: 3 }, touches: { done: 5, target: 12 } },
    inbound: { newLeads: 1 },
    recentMoves: [{ id: 9, firm: 'Northwind Estate Law', from: 'demo', to: 'pilot', at: '2026-10-17T19:30:00.000Z', by: 'Founder A' }],
    ...over,
  };
}

describe('sales feed', () => {
  const feed = { project: 'autoinherit', urlEnv: 'AUTOINHERIT_SALES_FEED_URL' };

  it('accepts only a AutoInherit sales link', () => {
    expect(isSalesFeedUrl(LINK)).toBe(true);
    expect(isSalesFeedUrl(`http://127.0.0.1:3000/api/feeds/${TOKEN}/sales.json`)).toBe(true);
    expect(isSalesFeedUrl(`http://autoinherit.example/api/feeds/${TOKEN}/sales.json`)).toBe(false);
    expect(isSalesFeedUrl(`https://u:p@autoinherit.example/api/feeds/${TOKEN}/sales.json`)).toBe(false);
    expect(isSalesFeedUrl(`https://autoinherit.example/api/feeds/${TOKEN}/calendar.ics`)).toBe(false);
    expect(isSalesFeedUrl('https://autoinherit.example/api/feeds/short/sales.json')).toBe(false);
  });

  it('explains a missing, malformed or revoked link without ever echoing it', async () => {
    expect((await readSalesFeed(feed, {})).detail).toContain('make one in the CRM');
    expect((await readSalesFeed(feed, { AUTOINHERIT_SALES_FEED_URL: 'https://evil.example/x' })).detail).toBe("AUTOINHERIT_SALES_FEED_URL isn't a AutoInherit sales link");
    const revoked = await readSalesFeed(feed, { AUTOINHERIT_SALES_FEED_URL: LINK }, { fetch: fakeFetch({}) });
    expect(revoked).toMatchObject({ ok: false, feed: null });
    expect(revoked.detail).toContain('turned off or replaced');
    expect(JSON.stringify(revoked)).not.toContain(TOKEN);
  });

  it('parses a version 1 payload', async () => {
    const snap = await readSalesFeed(feed, { AUTOINHERIT_SALES_FEED_URL: LINK }, { fetch: fakeFetch({ [LINK]: { body: salesFeed() } }) });
    expect(snap.ok).toBe(true);
    expect(snap.feed?.killCriterion.conversations.total).toBe(4);
    const future = await readSalesFeed(feed, { AUTOINHERIT_SALES_FEED_URL: LINK }, { fetch: fakeFetch({ [LINK]: { body: { ...salesFeed(), version: 2 } } }) });
    expect(future.ok).toBe(false);
  });

  it('announces what changed since the last read, at most three at a time', () => {
    const seen = { moves: new Set([9]), conversations: 4, paying: 0, leads: 1 };
    expect(salesInterrupts(salesFeed(), seen, 'AutoInherit', 'Boss')).toEqual([]);
    const later = salesFeed({
      killCriterion: { ...salesFeed().killCriterion, conversations: { ...salesFeed().killCriterion.conversations, total: 5 } },
      inbound: { newLeads: 3 },
      recentMoves: [
        { id: 11, firm: 'Contoso Wealth', from: 'contacted', to: 'conversation', at: '2026-10-18T16:00:00.000Z', by: 'Founder B' },
        { id: 10, firm: 'Fabrikam Trust', from: 'lead', to: 'contacted', at: '2026-10-18T15:00:00.000Z', by: null },
        ...salesFeed().recentMoves,
      ],
    });
    const out = salesInterrupts(later, seen, 'AutoInherit', 'Boss');
    expect(out.map((i) => i.text)).toEqual([
      'Contoso Wealth just moved to Conversation in AutoInherit, logged by Founder B.',
      "That's conversation 5 of 20 toward the kill criterion, Boss.",
      '2 new website leads are waiting in the AutoInherit inbox.',
    ]);
    const paying = salesFeed({ killCriterion: { ...salesFeed().killCriterion, paying: { count: 1, target: 1, monthlyUsd: 99, firms: ['Northwind Estate Law'] } } });
    expect(salesInterrupts(paying, seen, 'AutoInherit', 'Boss')[0]?.text).toBe("Boss, AutoInherit has a paying firm: Northwind Estate Law. That's 1 of 1.");
  });
});

describe('feeds in the portfolio snapshot', () => {
  it('reports both feeds, and each is cached so the HUD and routines share one read', async () => {
    const cfg = AiosConfigSchema.parse({
      projects: [{ id: 'goinvesting', name: 'Investor Council', path: join(root, 'nope'), tagline: 'x', accent: '#34D399' }],
      feeds: { investing: investingFeed, sales: { project: 'goinvesting', urlEnv: 'SALES_URL' } },
    });
    let calls = 0;
    const base = fakeFetch({ 'http://127.0.0.1:8080/api/account': { body: account }, 'http://127.0.0.1:8080/api/positions': { body: positions }, [LINK]: { body: salesFeed() } });
    const counting = (async (input: string | URL | Request, init?: RequestInit) => {
      calls += 1;
      return base(input, init);
    }) as typeof fetch;
    const feeds = new FeedService(cfg, { SALES_URL: LINK }, { fetch: counting });
    const service = new PortfolioService(cfg, { feeds, cursorUserDir: join(root, 'no-cursor'), cursorHome: join(root, 'no-cursor'), claudeHome: join(root, 'no-claude') });
    const snapshot = await service.snapshot(true);
    expect(snapshot.feeds.investing?.totalPlPct).toBe(18.961);
    expect(snapshot.feeds.sales?.feed?.inbound.newLeads).toBe(1);
    expect(snapshot.projects[0]?.activity).toMatchObject({ cursorSessions: 0, lastCursorAt: null });
    expect(snapshot.projects[0]?.source).toBe('config');
    const before = calls;
    await service.investing();
    await service.sales();
    expect(calls).toBe(before);
    await service.investing(true);
    expect(calls).toBe(before + 2);
  });

  it('speaks both in one brief sentence', () => {
    const inv = { project: 'goinvesting', ok: true, checkedAt: 0, equity: 118960.6, lastEquity: 118896.61, cash: 1, dayPl: 63.99, dayPlPct: 0.054, startingEquity: 100_000, totalPl: 18960.6, totalPlPct: 18.961, positions: [] };
    expect(feedsSentence({ investing: inv, sales: { project: 'autoinherit', ok: true, checkedAt: 0, feed: salesFeed() } }, 'AutoInherit')).toBe(
      'The investor account is up 18.96% since the $100,000 start, and up 0.05% today; AutoInherit has 4 of 20 conversations with 57 days to the kill criterion.',
    );
    expect(feedsSentence({ investing: { ...inv, ok: false }, sales: null }, 'AutoInherit')).toBe('');
    expect(money(-12.5)).toBe('-$12.50');
    expect(percent(-0.054)).toBe('0.05%');
  });
});

describe('money and sales commands', () => {
  const findProject = (text: string) => {
    if (/\binvestor council\b|\bgoinvesting\b|\btrading\b/.test(text)) return 'goinvesting';
    if (/\bauto ?inherit\b|\bcrm\b/.test(text)) return 'autoinherit';
    return undefined;
  };
  const kind = (text: string) => parseIntent(text, { findProject }).kind;

  it.each([
    ['How is my investor account doing?', 'investing'],
    ['Jarvis, what percent is my investor account up', 'investing'],
    ['How much is my trading account up today?', 'investing'],
    ['how are my investments', 'investing'],
    ["what's my P and L", 'investing'],
    ['show me my positions', 'investing'],
    ['How are AutoInherit sales?', 'sales'],
    ['sales update', 'sales'],
    ['show me the pipeline', 'sales'],
    ['how many conversations do we have', 'sales'],
    ['any new leads?', 'sales'],
    ['CRM numbers', 'sales'],
    ['Are you finally able to access my AutoInherit CRM?', 'sales'],
    ['can you see my actual sales', 'sales'],
    ['is jarvis connected to the CRM', 'sales'],
    // Neighbours that must keep their meaning.
    ['is the investor council up', 'services'],
    ['status on the investor council', 'project_status'],
    ['status on AutoInherit', 'project_status'],
    ['when is the first usable sales loop due', 'deadlines'],
    ['what do you remember about the kill criterion', 'memory_search'],
    ['research the CRM AI provider decision', 'research'],
  ])('“%s” → %s', (text, expected) => {
    expect(kind(text)).toBe(expected);
  });
});

/** Live, read-only: this machine's Cursor folders and the running Investor Council. Skips elsewhere. */
describe('live feeds and discovery (read-only)', () => {
  const live = loadConfig(join(__dirname, '..'));
  const workspaces = listCursorWorkspaces();

  it.skipIf(workspaces.length === 0 || !live.discovery.cursor)('finds Cursor folders beyond the configured projects', () => {
    const found = discoverCursorProjects(live, { workspaces });
    if (process.env.AIOS_PRINT) for (const p of found) console.log(`${p.id.padEnd(24)} ${p.name.padEnd(36)} ${p.path} — ${p.tagline}`);
    const configuredPaths = new Set(live.projects.map((p) => p.path));
    for (const p of found) expect(configuredPaths.has(p.path)).toBe(false);
  });

  it('reads the investor account when the Investor Council is running', async () => {
    const feed = live.feeds.investing;
    if (!feed) return;
    const inv = await readInvestorAccount(feed, { timeoutMs: 6_000 });
    if (process.env.AIOS_PRINT) console.log(JSON.stringify({ ...inv, positions: inv.positions.length }));
    if (!inv.ok) return; // not running here: nothing to check
    expect(inv.equity).toBeGreaterThan(0);
    expect(inv.totalPlPct).toBeCloseTo(((inv.equity ?? 0) - feed.startingEquity) / feed.startingEquity * 100, 2);
  }, 15_000);
});

/** The real runtime on this machine: Cursor folders on the board, and the money questions answered by voice. */
describe.skipIf(!existsSync(expandHome('~/TagDataLatest/TagData_fullstack')))('AutoInherit HQ on the live config (read-only)', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'aios-feeds-live-'));
  afterAll(() => rmSync(dataDir, { recursive: true, force: true }));
  // No sales link in this env: the answer must say how to make one, not fail.
  const runtime = createRuntime({ repoRoot: join(__dirname, '..'), dataDir, env: { PATH: process.env.PATH, OLLAMA_HOST: 'http://127.0.0.1:9', AIOS_EMBED_MODEL: 'off' } });

  async function ask(text: string): Promise<{ said: string; events: BrainEvent[] }> {
    const events: BrainEvent[] = [];
    await runtime.orchestrator.run({ text, source: 'text' }, (e) => events.push(BrainEventSchema.parse(e)), new AbortController().signal);
    const said = events.filter((e) => e.type === 'say').map((e) => (e as { text: string }).text).join(' ');
    if (process.env.AIOS_PRINT) console.log(`> ${text}\n${said}\n`);
    return { said, events };
  }

  it('watches AutoInherit only: no Cursor folders, no investing watch, the sales watch on', () => {
    expect(runtime.config.projects.some((p) => p.source === 'cursor')).toBe(false);
    expect(runtime.portfolio.projects.map((p) => p.id)).toEqual(['autoinherit']);
    const ids = runtime.scheduler.list().map((r) => r.id);
    expect(ids).toContain('sales-watch');
    expect(ids).not.toContain('investing-watch');
  });

  it('says plainly that no investor account is wired up', async () => {
    const { said } = await ask('How is my investor account doing?');
    expect(said).toMatch(/^No investor account is wired up, Boss\./);
  }, 20_000);

  it('explains how to connect sales when no link is set', async () => {
    const { said, events } = await ask('How are AutoInherit sales?');
    expect(said).toBe("AutoInherit isn't connected yet, Boss. Make a sales link in the CRM under Settings, Team, and paste it where the steps on screen say.");
    const steps = events.find((e) => e.type === 'artifact') as { artifact?: { body: string } } | undefined;
    expect(JSON.stringify(steps)).toContain('AUTOINHERIT_SALES_FEED_URL=<the link>');
  });

  it('briefs on AutoInherit alone, from the kill criterion down', async () => {
    const { said, events } = await ask('brief me');
    expect(said).toMatch(/^Boss, (?:\d+|[a-z-]+) days? to AutoInherit's kill criterion, and I can't count conversations until the sales link is connected\./);
    expect(said).not.toMatch(/GoMojo|investor|Roblox|leads the board/i);
    const report = events.find((e) => e.type === 'artifact') as { artifact?: { title: string; body: string } } | undefined;
    expect(report?.artifact?.title).toBe('AutoInherit HQ — brief');
    expect(report?.artifact?.body).toContain('Channel: 0 unread, 0 open asks waiting on you (from Jansen)');
  }, 30_000);
});
