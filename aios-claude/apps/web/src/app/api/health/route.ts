export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Render's health check: answers without touching state, models or GitHub, and says nothing about them. */
export function GET(): Response {
  return new Response('ok', { headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
}
