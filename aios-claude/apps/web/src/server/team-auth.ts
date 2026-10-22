import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { TeamMember } from '@aios/portfolio';

/**
 * Sign-in for the hosted HQ (AIOS_HOSTED=1), where AIOS answers on the internet instead of
 * 127.0.0.1. Each founder has an access code in the server's environment
 * (AIOS_ACCESS_<ID>, e.g. AIOS_ACCESS_JANSEN); signing in sets an HttpOnly session cookie
 * signed with AIOS_SESSION_SECRET. Every API call then needs that cookie AND a per-session
 * token embedded in the page (the same double check the local build does with its boot token).
 *
 * Revoking a founder: delete their AIOS_ACCESS_* variable (their cookie stops working at once).
 * Signing everyone out: rotate AIOS_SESSION_SECRET.
 */

export const HOSTED = process.env.AIOS_HOSTED === '1';
export const SESSION_COOKIE = 'aios_session';
const MAX_AGE_S = 30 * 86_400;
const MIN_CODE = 10;

export interface Session {
  member: string;
  iat: number;
  exp: number;
  version: string;
}

function secret(): string {
  const value = process.env.AIOS_SESSION_SECRET ?? '';
  if (value.length < 32) throw new Error('AIOS_SESSION_SECRET must be set to at least 32 random characters on a hosted AIOS.');
  return value;
}

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64url');
const sign = (payload: string) => createHmac('sha256', secret()).update(payload).digest('base64url');

function same(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y) && a.length === b.length;
}

/** The access code configured for a member, if it is long enough to count. */
export function accessCode(memberId: string): string | null {
  const code = process.env[`AIOS_ACCESS_${memberId.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`] ?? '';
  return code.length >= MIN_CODE ? code : null;
}

/** Members who can sign in: on the team and with an access code set. */
export function signInMembers(members: readonly TeamMember[]): TeamMember[] {
  return members.filter((m) => accessCode(m.id) !== null);
}

export function verifyAccess(memberId: string, code: string): boolean {
  const expected = accessCode(memberId);
  // Always compare, so an unknown member costs the same as a wrong code.
  return same(code, expected ?? `\u0000${code}`) && expected !== null;
}

function cookieValue(member: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const code = accessCode(member);
  if (!code) throw new Error('No access code is configured for this account.');
  const body = b64(JSON.stringify({ m: member, iat, exp: iat + MAX_AGE_S, v: sign(`credential|${member}|${code}`) }));
  return `${body}.${sign(body)}`;
}

/** True when the request reached us over HTTPS (Render terminates TLS in front of the app). */
export function isSecure(request: Request): boolean {
  return (request.headers.get('x-forwarded-proto') ?? new URL(request.url).protocol.replace(':', '')).split(',')[0]?.trim() === 'https';
}

export function sessionCookie(member: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${cookieValue(member)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_S}${secure ? '; Secure' : ''}`;
}

export function clearedCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

function cookieFrom(header: string | null): string | null {
  for (const part of (header ?? '').split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === SESSION_COOKIE) return rest.join('=') || null;
  }
  return null;
}

/** The signed-in founder, or null (bad signature, expired, or their access code was removed). */
export function readSessionCookie(value: string | null, now = Date.now()): Session | null {
  if (!value) return null;
  const [body, mac, extra] = value.split('.');
  if (extra !== undefined) return null;
  if (!body || !mac) return null;
  let expected: string;
  try {
    expected = sign(body);
  } catch {
    return null;
  }
  if (!same(mac, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { m?: unknown; iat?: unknown; exp?: unknown; v?: unknown };
    if (typeof data.m !== 'string' || typeof data.iat !== 'number' || typeof data.exp !== 'number' || typeof data.v !== 'string') return null;
    if (!Number.isInteger(data.iat) || !Number.isInteger(data.exp) || data.iat * 1000 > now + 60_000 || data.exp <= data.iat || data.exp * 1000 <= now) return null;
    const code = accessCode(data.m);
    if (code === null || !same(data.v, sign(`credential|${data.m}|${code}`))) return null;
    return { member: data.m, iat: data.iat, exp: data.exp, version: data.v };
  } catch {
    return null;
  }
}

export function readSession(request: Request): Session | null {
  return readSessionCookie(cookieFrom(request.headers.get('cookie')));
}

/** Per-session API token: embedded in the page, sent back on every call (defeats CSRF). */
export function apiToken(session: Session): string {
  return sign(`api|${session.member}|${session.iat}|${session.version}`);
}

export function tokenMatches(session: Session, provided: string | null): boolean {
  return Boolean(provided) && same(provided as string, apiToken(session));
}

// ── Login throttling ───────────────────────────────────────────────────────
const WINDOW_MS = 15 * 60_000;
const attempts = new Map<string, { count: number; resetAt: number }>();

/** Ten tries per address and twenty per member every fifteen minutes; returns seconds to wait, or 0. */
export function throttle(keys: string[], now = Date.now()): number {
  let wait = 0;
  for (const key of keys) {
    const limit = key.startsWith('member:') ? 20 : 10;
    const entry = attempts.get(key);
    if (!entry || entry.resetAt <= now) {
      attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
      continue;
    }
    entry.count += 1;
    if (entry.count > limit) wait = Math.max(wait, Math.ceil((entry.resetAt - now) / 1000));
  }
  if (attempts.size > 5_000) for (const [key, entry] of attempts) if (entry.resetAt <= now) attempts.delete(key);
  return wait;
}

/** The client address as Render's proxy reports it (first hop). */
export function clientAddress(request: Request): string {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || 'unknown';
}
