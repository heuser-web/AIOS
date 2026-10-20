import { z } from 'zod';
import { json, parseBody } from '@/server/http';
import { getRuntime } from '@/server/runtime';
import { actorOf, guard } from '@/server/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  return json(await getRuntime().status(actorOf(request)));
}

const ActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('kill'), reason: z.string().max(120).optional() }),
  z.object({ action: z.literal('release') }),
  z.object({ action: z.literal('warm') }),
  z.object({ action: z.literal('verify-memory') }),
]);

/** Kill switch (⌘⇧K), local model warm-up, and memory re-verification. */
export async function POST(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const body = await parseBody(request, ActionSchema);
  if (!body.ok) return body.response;
  const aios = getRuntime();
  switch (body.data.action) {
    case 'kill':
      aios.gateway.killSwitch.engage(body.data.reason ?? 'Engaged from the HUD');
      return json({ killSwitch: aios.gateway.killSwitch.snapshot() });
    case 'release':
      aios.gateway.killSwitch.release();
      return json({ killSwitch: aios.gateway.killSwitch.snapshot() });
    case 'warm':
      return json({ model: await aios.router.warmLocal() });
    case 'verify-memory':
      return json({ seeds: aios.verifySeeds() });
  }
}
