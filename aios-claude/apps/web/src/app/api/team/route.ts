import { TeamActionRequestSchema, TeamPostRequestSchema, type TeamState } from '@aios/agents/team';
import { json, parseBody } from '@/server/http';
import { getRuntime } from '@/server/runtime';
import { actorOf, guard } from '@/server/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The founders' board: the thread, my read marker, who is online. */
function state(member: string | null): TeamState | null {
  const aios = getRuntime();
  const team = aios.config.team;
  if (!team || !aios.team) return null;
  return {
    name: team.name,
    venture: team.venture,
    me: member,
    members: team.members.map((m) => ({ id: m.id, name: m.name, ...(m.fullName ? { fullName: m.fullName } : {}), role: m.role, callsign: m.callsign })),
    messages: aios.team.list(),
    lastRead: member ? aios.team.lastRead(member) : 0,
    online: aios.team.online(),
  };
}

export async function GET(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const body = state(actorOf(request));
  return body ? json(body) : json({ error: 'No team is configured.' }, 404);
}

/** Posts a note, ask or decision from the board's composer. */
export async function POST(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const aios = getRuntime();
  const member = actorOf(request);
  if (!aios.team || !member || !aios.team.member(member)) return json({ error: 'Only a team member can post.' }, 403);
  const body = await parseBody(request, TeamPostRequestSchema);
  if (!body.ok) return body.response;
  // Through the gateway, so a post from the board is audited exactly like one said to J.A.R.V.I.S.
  const result = await aios.gateway.request({
    tool: 'team.post',
    args: { from: member, kind: body.data.kind, text: body.data.text, ...(body.data.to ? { to: body.data.to } : {}), ...(body.data.replyTo ? { replyTo: body.data.replyTo } : {}), via: 'board' },
    runId: `board_${Date.now().toString(36)}`,
  });
  if (result.status !== 'ok') return json({ error: result.status === 'error' ? result.error : result.status === 'denied' ? result.reason : 'Not posted.' }, 400);
  return json({ message: result.result });
}

/** Marks the thread read up to a time, or closes / reopens an ask. */
export async function PUT(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const aios = getRuntime();
  const member = actorOf(request);
  if (!aios.team || !member || !aios.team.member(member)) return json({ error: 'Only a team member can do that.' }, 403);
  const body = await parseBody(request, TeamActionRequestSchema);
  if (!body.ok) return body.response;
  // On a Mac linked to the HQ these land on the HQ's board, not only this copy.
  const ops = aios.teamOps;
  if (!ops) return json({ error: 'No team is configured.' }, 404);
  try {
    if (body.data.action === 'read') return json({ lastRead: await ops.markRead(member, body.data.at) });
    const message = await ops.setDone(body.data.id, member, body.data.done);
    return message ? json({ message }) : json({ error: 'No such ask.' }, 404);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'The HQ did not answer.' }, 502);
  }
}
