import { MemberProfileUpdateSchema } from '@aios/agents/profile';
import { json, parseBody } from '@/server/http';
import { getRuntime } from '@/server/runtime';
import { actorOf, guard } from '@/server/security';
import { flushStateSync } from '@/server/state-sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const member = actorOf(request);
  const profile = member ? getRuntime().profiles.get(member) : null;
  return profile ? json(profile) : json({ error: 'No account profile is available.' }, 404);
}

export async function PUT(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const member = actorOf(request);
  if (!member || !getRuntime().profiles.get(member)) return json({ error: 'Only a team member can update their profile.' }, 403);
  const body = await parseBody(request, MemberProfileUpdateSchema);
  if (!body.ok) return body.response;
  try {
    const profile = getRuntime().profiles.update(member, body.data);
    await flushStateSync();
    return json(profile);
  } catch {
    return json({ error: 'Your preferences could not be saved. Please try again.' }, 503);
  }
}
