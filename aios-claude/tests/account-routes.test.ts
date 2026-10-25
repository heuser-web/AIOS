import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore } from '@aios/memory';
import { ProfileStore } from '@aios/agents';

let memory: MemoryStore;
let profiles: ProfileStore;
vi.mock('@/server/runtime', () => ({ getRuntime: () => ({ memory, profiles }) }));
// Session-cookie validation is covered by team-auth.test; actorOf represents that trusted result.
vi.mock('@/server/security', () => ({
  guard: (request: Request) => request.headers.has('test-session') ? null : Response.json({}, { status: 401 }),
  actorOf: (request: Request) => request.headers.get('test-session'),
}));
const flush = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/server/state-sync', () => ({ flushStateSync: flush }));
import { GET as browse, POST as search } from '@/app/api/memory/route';
import { GET as readProfile, PUT as saveProfile } from '@/app/api/profile/route';

const members = [
  { id: 'roman', name: 'Roman', role: 'Co-founder', callsign: 'Boss', aliases: [] },
  { id: 'jansen', name: 'Jansen', role: 'Co-founder', callsign: 'Jansen', aliases: [] },
];
const request = (path: string, actor?: string, body?: unknown) => new Request(`https://hq.example${path}`, {
  method: body === undefined ? 'GET' : 'POST',
  headers: { ...(actor ? { 'test-session': actor } : {}), 'content-type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

beforeEach(() => {
  flush.mockClear();
  memory = new MemoryStore();
  profiles = new ProfileStore(members);
  memory.upsert({ id: 'private', tier: 'working', text: 'Orchid Roman private note', tags: ['actor:roman'], createdAt: 1 });
  memory.upsert({ id: 'shared', tier: 'semantic', text: 'Orchid shared note', tags: ['remembered', 'user-note', 'actor:roman'], createdAt: 2 });
});

describe('account API boundaries', () => {
  it('refuses signed-out browsing, search and profile reads or writes', async () => {
    expect((await browse(request('/api/memory'))).status).toBe(401);
    expect((await search(request('/api/memory', undefined, { query: 'Orchid' }))).status).toBe(401);
    expect((await readProfile(request('/api/profile'))).status).toBe(401);
    expect((await saveProfile(request('/api/profile', undefined, {}))).status).toBe(401);
  });

  it('derives memory visibility from session, never a query or body actor', async () => {
    const roman = await (await browse(request('/api/memory?tier=working', 'roman'))).json();
    const jansen = await (await browse(request('/api/memory?tier=working&actor=roman', 'jansen'))).json();
    expect(roman.records).toHaveLength(1);
    expect(jansen.records).toEqual([]);
    expect(jansen.counts.working).toBe(0);
    const found = await (await search(request('/api/memory', 'jansen', { query: 'Orchid', actor: 'roman' }))).json();
    expect(JSON.stringify(found)).not.toContain('Roman private note');
    expect(JSON.stringify(found)).toContain('shared note');
  });

  it('updates only the signed-in profile and waits for durable acknowledgment', async () => {
    const input = { callsign: 'Chief', responsibilities: 'Sales', focus: 'Book three demos', assistantStyle: 'Keep it short' };
    const response = await saveProfile(request('/api/profile', 'jansen', input));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ memberId: 'jansen', ...input });
    expect(flush).toHaveBeenCalledOnce();
    expect(profiles.get('roman')?.focus).toBe('');
    expect((await saveProfile(request('/api/profile', 'roman', { ...input, memberId: 'jansen' }))).status).toBe(400);
    flush.mockRejectedValueOnce(new Error('offline'));
    expect((await saveProfile(request('/api/profile', 'jansen', input))).status).toBe(503);
  });
});
