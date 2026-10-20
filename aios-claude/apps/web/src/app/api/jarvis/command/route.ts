import { CommandRequestSchema } from '@aios/agents';
import { ndjson, parseBody } from '@/server/http';
import { readyRuntime } from '@/server/runtime';
import { actorOf, guard } from '@/server/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Voice and text commands → validated → orchestrator → NDJSON stream of brain events. */
export async function POST(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const body = await parseBody(request, CommandRequestSchema);
  if (!body.ok) return body.response;
  const aios = await readyRuntime();
  return ndjson(request, (emit, signal) => aios.orchestratorFor(actorOf(request)).run(body.data, emit, signal));
}
