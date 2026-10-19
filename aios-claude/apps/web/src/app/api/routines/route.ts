import { z } from 'zod';
import { json, parseBody } from '@/server/http';
import { getRuntime } from '@/server/runtime';
import { guard } from '@/server/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BodySchema = z.object({ id: z.string().min(1).max(60), action: z.enum(['run', 'enable', 'disable']) });

export async function POST(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const body = await parseBody(request, BodySchema);
  if (!body.ok) return body.response;
  const scheduler = getRuntime().scheduler;
  const result = body.data.action === 'run' ? await scheduler.runNow(body.data.id) : scheduler.setEnabled(body.data.id, body.data.action === 'enable');
  return result ? json({ routine: result }) : json({ error: 'Unknown routine' }, 404);
}
