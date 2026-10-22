import { TeamActionRequestSchema, TeamPostRequestSchema } from '@aios/agents/team';
import type { LinkState } from '@aios/agents';
import { z } from 'zod';
import { json, parseBody } from '@/server/http';
import { getRuntime } from '@/server/runtime';
import { clientAddress, HOSTED, throttle, verifyAccess } from '@/server/team-auth';
import { storageReady, flushStateSync } from '@/server/state-sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The hosted HQ's door for a founder's Mac (AIOS_HQ_URL + AIOS_HQ_CODE in the Mac's
 * .env.local): the same board and shared notes, authenticated by the founder's own access
 * code. Only failed attempts count toward the throttle, so a Mac polling every 15 s never
 * locks itself out.
 */
function linked(request: Request): { member: string } | Response {
  if (!HOSTED) return json({ error: 'The link exists only on the hosted HQ.' }, 404);
  const member = (request.headers.get('x-aios-member') ?? '').trim();
  const code = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const team = getRuntime().config.team;
  if (member && code && team?.members.some((m) => m.id === member) && verifyAccess(member, code)) {
    return storageReady() ? { member } : json({ error: 'Shared storage is temporarily unavailable.' }, 503);
  }
  const wait = throttle([`ip:${clientAddress(request)}`, `member:${member || 'unknown'}`]);
  if (wait > 0) return new Response(JSON.stringify({ error: 'Too many failed tries.' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': String(wait) } });
  return json({ error: 'That access code does not match.' }, 401);
}

const NoteRequestSchema = z.object({ note: z.object({ text: z.string().trim().min(1).max(2000), project: z.string().max(60).optional() }) });

export async function GET(request: Request): Promise<Response> {
  const who = linked(request);
  if (who instanceof Response) return who;
  const aios = getRuntime();
  if (!aios.team) return json({ error: 'No team is configured.' }, 404);
  if (new URL(request.url).searchParams.get('present') === '1') aios.team.touch(who.member);
  const reads = Object.fromEntries((aios.config.team?.members ?? []).map((m) => [m.id, aios.team?.lastRead(m.id) ?? 0]));
  // Notes either founder taught J.A.R.V.I.S. (not facts learned in passing, not the curated seeds).
  const notes = aios.memory
    .list({ tier: 'semantic' })
    .filter((r) => r.tags.includes('user-note') && r.tags.includes('remembered'))
    .slice(0, 200)
    .map((r) => ({ id: r.id, text: r.text, createdAt: r.createdAt, ...(r.title ? { title: r.title } : {}), ...(r.project ? { project: r.project } : {}), ...(r.tags.find((t) => t.startsWith('actor:')) ? { by: r.tags.find((t) => t.startsWith('actor:'))?.slice(6) } : {}) }));
  const state: LinkState = { messages: aios.team.list(), reads, online: aios.team.online(), notes };
  return json(state);
}

export async function POST(request: Request): Promise<Response> {
  const who = linked(request);
  if (who instanceof Response) return who;
  const aios = getRuntime();
  const raw = (await request.clone().json().catch(() => null)) as { note?: unknown } | null;
  const runId = `link_${Date.now().toString(36)}`;
  if (raw && typeof raw === 'object' && 'note' in raw) {
    const body = await parseBody(request, NoteRequestSchema);
    if (!body.ok) return body.response;
    const name = aios.config.team?.members.find((m) => m.id === who.member)?.name ?? who.member;
    const result = await aios.gateway.request({
      tool: 'memory.write',
      args: { text: body.data.note.text, tier: 'semantic', tags: ['remembered', `actor:${who.member}`], title: `Note from ${name}`, ...(body.data.note.project ? { project: body.data.note.project } : {}) },
      runId,
    });
    if (result.status !== 'ok') return json({ error: result.status === 'error' ? result.error : 'Not filed.' }, 400);
    try { await flushStateSync(); } catch { return json({ error: 'Your note could not be saved. Please try again.' }, 503); }
    const record = result.result as { id: string; text: string; createdAt: number; title?: string; project?: string };
    return json({ note: { id: record.id, text: record.text, createdAt: record.createdAt, by: who.member, ...(record.title ? { title: record.title } : {}), ...(record.project ? { project: record.project } : {}) } });
  }
  const body = await parseBody(request, TeamPostRequestSchema);
  if (!body.ok) return body.response;
  const result = await aios.gateway.request({
    tool: 'team.post',
    args: { from: who.member, kind: body.data.kind, text: body.data.text, ...(body.data.to ? { to: body.data.to } : {}), ...(body.data.replyTo ? { replyTo: body.data.replyTo } : {}), via: 'mac' },
    runId,
  });
  if (result.status !== 'ok') return json({ error: result.status === 'error' ? result.error : 'Not posted.' }, 400);
  return json({ message: result.result });
}

export async function PUT(request: Request): Promise<Response> {
  const who = linked(request);
  if (who instanceof Response) return who;
  const aios = getRuntime();
  if (!aios.team) return json({ error: 'No team is configured.' }, 404);
  const body = await parseBody(request, TeamActionRequestSchema);
  if (!body.ok) return body.response;
  if (!aios.teamOps) return json({ error: 'No team is configured.' }, 404);
  try {
    if (body.data.action === 'read') return json({ lastRead: await aios.teamOps.markRead(who.member, body.data.at) });
    const message = await aios.teamOps.setDone(body.data.id, who.member, body.data.done);
    return message ? json({ message }) : json({ error: 'No such ask.' }, 404);
  } catch {
    return json({ error: 'Your update could not be saved. Please try again.' }, 503);
  }
}
