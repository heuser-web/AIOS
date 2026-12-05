import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Sign-in for the hosted HQ: the only thing between the internet and the founders' board.
 * The env is set before the modules load, exactly as on the server.
 */

process.env.AIOS_HOSTED = '1';
process.env.AIOS_PERSISTENT_DISK = '1';
process.env.AIOS_SESSION_SECRET = 'x'.repeat(48);
process.env.AIOS_ACCESS_ROMAN = 'roman-correct-horse';
process.env.AIOS_ACCESS_JANSEN = 'jansen-battery-staple';

type Auth = typeof import('@/server/team-auth');
type Security = typeof import('@/server/security');
let auth: Auth;
let security: Security;

beforeAll(async () => {
  auth = await import('@/server/team-auth');
  security = await import('@/server/security');
});

const MEMBERS = [
  { id: 'roman', name: 'Roman', callsign: 'Boss', role: 'Co-founder', aliases: [] },
  { id: 'jansen', name: 'Jansen', callsign: 'Jansen', role: 'Co-founder', aliases: [] },
  { id: 'guest', name: 'Guest', callsign: 'Guest', role: 'Advisor', aliases: [] },
];

const valueOf = (cookie: string) => cookie.split(';')[0]!.split('=').slice(1).join('=');

function request(path: string, init: { cookie?: string; token?: string; origin?: string; host?: string } = {}): Request {
  const headers = new Headers({ host: init.host ?? 'autoinherit-hq.onrender.com' });
  if (init.cookie) headers.set('cookie', `${auth.SESSION_COOKIE}=${init.cookie}`);
  if (init.token) headers.set('x-aios-token', init.token);
  if (init.origin) headers.set('origin', init.origin);
  return new Request(`https://autoinherit-hq.onrender.com${path}`, { headers });
}

describe('access codes', () => {
  it('lets in exactly the founders with a long-enough code', () => {
    expect(auth.signInMembers(MEMBERS).map((m) => m.id)).toEqual(['roman', 'jansen']);
    expect(auth.verifyAccess('jansen', 'jansen-battery-staple')).toBe(true);
    expect(auth.verifyAccess('jansen', 'roman-correct-horse')).toBe(false);
    expect(auth.verifyAccess('guest', 'anything-at-all')).toBe(false);
    process.env.AIOS_ACCESS_GUEST = 'short';
    expect(auth.signInMembers(MEMBERS).map((m) => m.id)).not.toContain('guest');
    delete process.env.AIOS_ACCESS_GUEST;
  });

  it('throttles guessing per address', () => {
    const keys = [`ip:203.0.113.${Math.floor(Math.random() * 200)}`];
    for (let i = 0; i < 10; i += 1) expect(auth.throttle(keys)).toBe(0);
    expect(auth.throttle(keys)).toBeGreaterThan(0);
  });
});

describe('session cookie', () => {
  it('round-trips a founder and is HttpOnly, Lax and Secure over HTTPS', () => {
    const cookie = auth.sessionCookie('jansen', true);
    expect(cookie).toMatch(/HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/);
    const session = auth.readSessionCookie(valueOf(cookie));
    expect(session?.member).toBe('jansen');
    expect(auth.tokenMatches(session!, auth.apiToken(session!))).toBe(true);
    expect(auth.tokenMatches(session!, 'nope')).toBe(false);
  });

  it('refuses a forged, tampered, expired or revoked session', () => {
    const value = valueOf(auth.sessionCookie('jansen', true));
    const [body, mac] = value.split('.') as [string, string];
    const forged = Buffer.from(JSON.stringify({ m: 'roman', iat: 1, exp: 9_999_999_999 })).toString('base64url');
    expect(auth.readSessionCookie(`${forged}.${mac}`)).toBeNull();
    expect(auth.readSessionCookie(`${body}.${mac.slice(0, -2)}xx`)).toBeNull();
    expect(auth.readSessionCookie(value, Date.now() + 31 * 86_400_000)).toBeNull();
    const saved = process.env.AIOS_ACCESS_JANSEN;
    delete process.env.AIOS_ACCESS_JANSEN;
    expect(auth.readSessionCookie(value)).toBeNull();
    process.env.AIOS_ACCESS_JANSEN = saved;
    expect(auth.readSessionCookie(value)?.member).toBe('jansen');
  });

  it('dies with the secret: rotating AIOS_SESSION_SECRET signs everyone out', () => {
    const value = valueOf(auth.sessionCookie('roman', true));
    process.env.AIOS_SESSION_SECRET = 'y'.repeat(48);
    expect(auth.readSessionCookie(value)).toBeNull();
    process.env.AIOS_SESSION_SECRET = 'x'.repeat(48);
    expect(auth.readSessionCookie(value)?.member).toBe('roman');
  });

  it('revokes existing sessions when a founder changes their access code', () => {
    const value = valueOf(auth.sessionCookie('jansen', true));
    const previous = process.env.AIOS_ACCESS_JANSEN;
    try {
      process.env.AIOS_ACCESS_JANSEN = 'new-jansen-private-code';
      expect(auth.readSessionCookie(value)).toBeNull();
      expect(auth.readSessionCookie(valueOf(auth.sessionCookie('jansen', true)))?.member).toBe('jansen');
      expect(auth.readSessionCookie(`${value}.trailing`)).toBeNull();
    } finally {
      process.env.AIOS_ACCESS_JANSEN = previous;
    }
  });
});

describe('hosted guard', () => {
  it('needs a session cookie, the matching token, and the same origin', async () => {
    const value = valueOf(auth.sessionCookie('roman', true));
    const session = auth.readSessionCookie(value)!;
    const token = auth.apiToken(session);

    const signedOut = security.guard(request('/api/system'));
    expect(signedOut?.status).toBe(401);
    expect(await signedOut?.json()).toMatchObject({ signIn: '/login' });
    expect(security.guard(request('/api/system', { cookie: value }))?.status).toBe(403);
    expect(security.guard(request('/api/system', { cookie: value, token: 'stale' }))?.status).toBe(403);
    expect(security.guard(request('/api/system', { cookie: value, token, origin: 'https://evil.example' }))?.status).toBe(403);
    expect(security.guard(request('/api/system', { cookie: value, token, origin: 'https://autoinherit-hq.onrender.com' }))).toBeNull();
    // Another founder's token does not fit this cookie.
    const other = auth.readSessionCookie(valueOf(auth.sessionCookie('jansen', true)))!;
    expect(security.guard(request('/api/system', { cookie: value, token: auth.apiToken(other) }))?.status).toBe(403);
    expect(security.actorOf(request('/api/system', { cookie: value, token }))).toBe('roman');
  });
});
