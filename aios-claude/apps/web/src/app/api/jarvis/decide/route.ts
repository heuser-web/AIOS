import { DecisionRequestSchema } from '@aios/agents';
import { ndjson, parseBody } from '@/server/http';
import { getRuntime } from '@/server/runtime';
import { actorOf, guard } from '@/server/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Approve or deny one approval card. The hash binds the decision to exactly what was shown. */
export async function POST(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const body = await parseBody(request, DecisionRequestSchema);
  if (!body.ok) return body.response;
  const aios = getRuntime();
  return ndjson(request, (emit, signal) => aios.orchestratorFor(actorOf(request)).decide(body.data, emit, signal));
}
