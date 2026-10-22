export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Readiness only; never exposes connection details or credentials. */
export function GET(): Response {
  const ready = storageReady();
  return new Response(ready ? 'ok' : 'unavailable', { status: ready ? 200 : 503, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
}
import { storageReady } from '@/server/state-sync';
