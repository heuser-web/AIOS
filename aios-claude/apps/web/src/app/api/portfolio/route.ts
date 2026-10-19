import { json } from '@/server/http';
import { getRuntime } from '@/server/runtime';
import { guard } from '@/server/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Live, read-only portfolio: git, planning, Claude-session activity, services, deadlines. */
export async function GET(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const force = new URL(request.url).searchParams.get('force') === '1';
  return json(await getRuntime().portfolio.snapshot(force));
}
