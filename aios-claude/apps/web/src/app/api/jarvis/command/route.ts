import { CommandRequestSchema } from '@aios/agents';
import type { BrainEvent } from '@aios/agents/events';
import { ndjson, parseBody } from '@/server/http';
import { readyRuntime } from '@/server/runtime';
import { actorOf, guard } from '@/server/security';
import { flushStateSync } from '@/server/state-sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Voice and text commands → validated → orchestrator → NDJSON stream of brain events. */
export async function POST(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const body = await parseBody(request, CommandRequestSchema);
  if (!body.ok) return body.response;
  const aios = await readyRuntime();
  return ndjson(request, async (emit, signal) => {
    const confirmed: BrainEvent[] = [];
    let runId = 'stream';
    const startedAt = Date.now();
    try {
      await aios.orchestratorFor(actorOf(request)).run(body.data, (event) => {
        if ('runId' in event) runId = event.runId;
        // Spoken confirmations must not precede the database acknowledgment.
        if (event.type === 'say' || event.type === 'done') confirmed.push(event);
        else emit(event);
      }, signal);
      await flushStateSync();
      for (const event of confirmed) emit(event);
    } catch {
      emit({ type: 'error', runId, message: 'Could not confirm that your request was saved. Check the shared conversation before retrying.', recoverable: true });
      emit({ type: 'done', runId, ok: false, durationMs: Date.now() - startedAt });
    }
  });
}
