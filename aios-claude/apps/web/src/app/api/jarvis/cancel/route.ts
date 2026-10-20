import { CancelRequestSchema } from '@aios/agents';
import { json, parseBody } from '@/server/http';
import { getRuntime } from '@/server/runtime';
import { actorOf, guard } from '@/server/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const body = await parseBody(request, CancelRequestSchema);
  if (!body.ok) return body.response;
  return json({ cancelled: getRuntime().orchestratorFor(actorOf(request)).cancel(body.data.runId) });
}
