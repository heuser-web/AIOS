import { z } from 'zod';
import { json, parseBody } from '@/server/http';
import { getRuntime } from '@/server/runtime';
import { clientAddress, HOSTED, isSecure, sessionCookie, signInMembers, throttle, verifyAccess } from '@/server/team-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LoginSchema = z.object({ member: z.string().min(1).max(40), code: z.string().min(1).max(200) });

/** Hosted only: a founder's access code buys a 30-day session cookie. */
export async function POST(request: Request): Promise<Response> {
  if (!HOSTED) return json({ error: 'Sign-in exists only on the hosted HQ.' }, 404);
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== request.headers.get('host')) return json({ error: 'Cross-origin request refused.' }, 403);
  const body = await parseBody(request, LoginSchema);
  if (!body.ok) return body.response;
  const wait = throttle([`ip:${clientAddress(request)}`, `member:${body.data.member}`]);
  if (wait > 0) return new Response(JSON.stringify({ error: `Too many tries. Wait ${Math.ceil(wait / 60)} minutes.` }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': String(wait), 'cache-control': 'no-store' } });
  const members = signInMembers(getRuntime().config.team?.members ?? []);
  const member = members.find((m) => m.id === body.data.member);
  // A small constant delay makes guessing slow without hurting a founder who typed it right.
  await new Promise((resolve) => setTimeout(resolve, 350));
  if (!member || !verifyAccess(member.id, body.data.code)) return json({ error: 'That code does not match.' }, 401);
  return new Response(JSON.stringify({ ok: true, member: member.id }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'set-cookie': sessionCookie(member.id, isSecure(request)) },
  });
}
