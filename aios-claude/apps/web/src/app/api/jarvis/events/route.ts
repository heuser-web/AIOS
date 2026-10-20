import type { PushEvent } from '@aios/agents';
import { getRuntime } from '@/server/runtime';
import { actorOf, guard } from '@/server/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const holder = globalThis as typeof globalThis & { __aiosStreams?: Set<() => void> };
/**
 * Open event streams. An SSE response never ends by itself, and Next's graceful
 * shutdown waits for open responses, so without this an open tab would keep the
 * server alive after Ctrl+C. On SIGINT/SIGTERM every stream is closed (the page
 * reconnects to the next server by itself).
 */
const streams = (holder.__aiosStreams ??= (() => {
  const open = new Set<() => void>();
  const closeAll = () => {
    for (const close of [...open]) close();
  };
  process.once('SIGINT', closeAll);
  process.once('SIGTERM', closeAll);
  return open;
})());

/**
 * Server push (SSE): background routines pulse the brainstem, proactive interrupts
 * reach J.A.R.V.I.S.'s voice, and approvals and the kill switch stay in sync across
 * tabs. EventSource cannot send headers, so the token rides in the query string.
 */
export async function GET(request: Request): Promise<Response> {
  const denied = guard(request, { allowQueryToken: true });
  if (denied) return denied;
  const aios = getRuntime();
  const member = actorOf(request);
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let leave: (() => void) | null = null;
  let close: (() => void) | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(sink) {
      const send = (event: PushEvent) => {
        try {
          sink.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          unsubscribe?.();
        }
      };
      sink.enqueue(encoder.encode('retry: 3000\n\n'));
      send({ type: 'hello', at: Date.now(), bootId: aios.bootId });
      const kill = aios.gateway.killSwitch.snapshot();
      send({ type: 'kill_switch', engaged: kill.engaged, reason: kill.reason, at: Date.now() });
      send({ type: 'approvals', pending: aios.pendingApprovals() });
      unsubscribe = aios.scheduler.subscribe(send);
      // An open HUD is presence on the founders' board ("Jansen is online").
      if (aios.team && member && aios.team.member(member)) leave = aios.team.join(member);
      if (aios.team) send({ type: 'presence', online: aios.team.online() });
      const end = () => {
        streams.delete(end);
        unsubscribe?.();
        leave?.();
        try {
          sink.close();
        } catch {
          // already closed
        }
      };
      close = end;
      streams.add(end);
      request.signal.addEventListener('abort', end);
      void aios.router.warmLocal();
    },
    cancel() {
      if (close) streams.delete(close);
      unsubscribe?.();
      leave?.();
    },
  });
  return new Response(stream, {
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' },
  });
}
