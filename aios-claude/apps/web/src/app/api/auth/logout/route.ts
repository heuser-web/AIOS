import { clearedCookie, HOSTED, isSecure } from '@/server/team-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== request.headers.get('host')) return Response.json({ error: 'Cross-origin request refused.' }, { status: 403 });
  return new Response(JSON.stringify({ ok: true }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...(HOSTED ? { 'set-cookie': clearedCookie(isSecure(request)) } : {}) },
  });
}
