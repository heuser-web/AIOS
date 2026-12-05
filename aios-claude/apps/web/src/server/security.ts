import { randomBytes, timingSafeEqual } from 'node:crypto';
import { getRuntime } from './runtime';
import { HOSTED, readSession, tokenMatches } from './team-auth';
import { storageReady } from './state-sync';

const holder = globalThis as typeof globalThis & { __aiosToken?: string };

/** Per-process secret embedded in the page; cross-site pages can never read it. */
export function bootToken(): string {
  if (!holder.__aiosToken) holder.__aiosToken = randomBytes(24).toString('base64url');
  return holder.__aiosToken;
}

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;

function sameToken(provided: string | null): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(bootToken());
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Origin / Sec-Fetch-Site must be this site (defeats CSRF from other sites). */
function crossSite(request: Request, host: string): Response | null {
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== host) return deny('Cross-origin request refused.');
    } catch {
      return deny('Malformed origin.');
    }
  }
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return deny('Cross-site request refused.');
  return null;
}

/**
 * AIOS can read your repositories and run your tests, so on a Mac every API call must come
 * from this page on this machine:
 *  - Host must be loopback (defeats DNS rebinding),
 *  - Origin / Sec-Fetch-Site must be same-origin (defeats CSRF from other sites),
 *  - the boot token must match (defeats any page that cannot read ours).
 *
 * Hosted (AIOS_HOSTED=1), the server has no repositories and no shell, and answers on the
 * internet: a signed session cookie replaces the loopback rule, and the per-session token
 * replaces the boot token. Same-origin checks apply either way.
 */
export function guard(request: Request, options: { allowQueryToken?: boolean } = {}): Response | null {
  const host = request.headers.get('host') ?? '';
  const header = request.headers.get('x-aios-token');
  const query = options.allowQueryToken ? new URL(request.url).searchParams.get('token') : null;
  if (HOSTED) {
    const refused = crossSite(request, host);
    if (refused) return refused;
    const session = readSession(request);
    if (!session) return Response.json({ error: 'Signed out — reload to sign in.', signIn: '/login' }, { status: 401, headers: { 'cache-control': 'no-store' } });
    if (!tokenMatches(session, header ?? query)) return deny('Missing or stale session token — reload the page.');
    if (!storageReady()) return Response.json({ error: 'Shared storage is unavailable. Please try again after the connection is restored.' }, { status: 503, headers: { 'cache-control': 'no-store' } });
    return null;
  }
  if (!LOCAL_HOST.test(host)) return deny('AIOS only answers on localhost.');
  const refused = crossSite(request, host);
  if (refused) return refused;
  if (!sameToken(header ?? query)) return deny('Missing or stale session token — reload the page.');
  return null;
}

/**
 * Who is asking: the signed-in founder when hosted; on a Mac, the team's `local` member.
 * Call only after `guard` passed.
 */
export function actorOf(request: Request): string | null {
  if (HOSTED) return readSession(request)?.member ?? null;
  return getRuntime().config.team?.local ?? null;
}

function deny(message: string): Response {
  return Response.json({ error: message }, { status: 403, headers: { 'cache-control': 'no-store' } });
}
