import { randomBytes, timingSafeEqual } from 'node:crypto';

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

/**
 * AIOS can read your repositories and run your tests, so every API call must come
 * from this page on this machine:
 *  - Host must be loopback (defeats DNS rebinding),
 *  - Origin / Sec-Fetch-Site must be same-origin (defeats CSRF from other sites),
 *  - the boot token must match (defeats any page that cannot read ours).
 */
export function guard(request: Request, options: { allowQueryToken?: boolean } = {}): Response | null {
  const host = request.headers.get('host') ?? '';
  if (!LOCAL_HOST.test(host)) return deny('AIOS only answers on localhost.');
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
  const header = request.headers.get('x-aios-token');
  const query = options.allowQueryToken ? new URL(request.url).searchParams.get('token') : null;
  if (!sameToken(header ?? query)) return deny('Missing or stale session token — reload the page.');
  return null;
}

function deny(message: string): Response {
  return Response.json({ error: message }, { status: 403, headers: { 'cache-control': 'no-store' } });
}
