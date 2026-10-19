import type { z } from 'zod';

export const NO_STORE = { 'cache-control': 'no-store' } as const;

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: NO_STORE });
}

export async function parseBody<S extends z.ZodTypeAny>(request: Request, schema: S): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: json({ error: 'Body must be JSON.' }, 400) };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, response: json({ error: 'Invalid request.', issues: parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`) }, 400) };
  }
  return { ok: true, data: parsed.data };
}

/**
 * Streams newline-delimited JSON. The work is cancelled if the browser goes away,
 * and a failure inside the producer still ends the stream cleanly.
 */
export function ndjson(request: Request, produce: (emit: (event: unknown) => void, signal: AbortSignal) => Promise<void>): Response {
  const encoder = new TextEncoder();
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  request.signal.addEventListener('abort', onAbort, { once: true });
  const stream = new ReadableStream<Uint8Array>({
    async start(sink) {
      let open = true;
      const emit = (event: unknown) => {
        if (!open) return;
        try {
          sink.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          open = false;
        }
      };
      try {
        await produce(emit, controller.signal);
      } catch (error) {
        emit({ type: 'error', runId: 'stream', message: error instanceof Error ? error.message : 'stream failed', recoverable: false });
      } finally {
        request.signal.removeEventListener('abort', onAbort);
        if (open) {
          open = false;
          try {
            sink.close();
          } catch {
            // already closed by the client
          }
        }
      }
    },
    cancel() {
      controller.abort();
    },
  });
  return new Response(stream, {
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' },
  });
}
