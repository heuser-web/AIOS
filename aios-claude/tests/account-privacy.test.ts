import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryOwnedBy, MemoryStore, type MemoryRecordInput } from '@aios/memory';
import { createRuntime, ProfileStore } from '@aios/agents';
import { MemberProfileUpdateSchema } from '@aios/agents/profile';
import { loadConfig } from '@aios/portfolio';
import { teamContext } from '../packages/agents/src/context';

const members = [
  { id: 'roman', name: 'Roman', role: 'Co-founder', callsign: 'Boss', aliases: [] },
  { id: 'jansen', name: 'Jansen', role: 'Co-founder', callsign: 'Jansen', aliases: [] },
];
const dirs: string[] = [];
const temp = () => { const dir = mkdtempSync(join(tmpdir(), 'aios-accounts-')); dirs.push(dir); return dir; };
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixtureMemory() {
  const memory = new MemoryStore();
  const rows: MemoryRecordInput[] = [
    { id: 'roman-private', tier: 'working', text: 'Orchid concerns about our pilot', tags: ['conversation', 'actor:roman'], createdAt: 1 },
    { id: 'jansen-private', tier: 'working', text: 'Orchid private concerns', tags: ['conversation', 'actor:jansen'], createdAt: 2 },
    { id: 'jansen-episode', tier: 'episodic', text: 'Orchid pilot personal decision', tags: ['actor:jansen'], createdAt: 3 },
    { id: 'jansen-learned', tier: 'semantic', text: 'Orchid personal preference', tags: ['learned', 'user-note', 'actor:jansen'], createdAt: 4 },
    { id: 'shared-note', tier: 'semantic', text: 'Orchid pilot is ready', tags: ['remembered', 'user-note', 'actor:jansen'], createdAt: 5 },
    { id: 'old-episode', tier: 'episodic', text: 'Orchid legacy unowned private history', createdAt: 6 },
  ];
  for (const row of rows) memory.upsert(row);
  return memory;
}

describe('personal memory visibility', () => {
  it('filters before ranking, limits, counts and browsing while retaining shared notes', async () => {
    const memory = fixtureMemory();
    expect(memory.list({ actor: 'roman' }).map((row) => row.id)).toEqual(['shared-note', 'roman-private']);
    const hits = await memory.searchAsync('Orchid', { actor: 'roman', limit: 10 });
    expect(hits.map((hit) => hit.record.id).sort()).toEqual(['roman-private', 'shared-note']);
    expect(memory.counts({ actor: 'roman' })).toMatchObject({ working: 1, episodic: 0, semantic: 1 });
    expect(memory.list({ actor: 'jansen' }).map((row) => row.id)).not.toContain('roman-private');
    expect(memory.list({ actor: null }).map((row) => row.id)).toEqual(['old-episode', 'shared-note']);
    expect(memoryOwnedBy(memory.get('shared-note')!, 'roman')).toBe(false);
    expect(memoryOwnedBy(memory.get('shared-note')!, 'jansen')).toBe(true);
  });

  it('keeps per-founder history across restart and scopes tools and audit output', async () => {
    const repoRoot = temp();
    const dataDir = temp();
    const raw = JSON.parse(readFileSync(join(__dirname, '..', 'aios.config.json'), 'utf8'));
    raw.projects = raw.projects.filter((project: { id: string }) => project.id === 'autoinherit');
    delete raw.projects[0].github;
    raw.projects[0].path = '/nonexistent/fixture-autoinherit';
    raw.projects[0].docs = [];
    raw.projects[0].planning = [];
    raw.discovery = { cursor: false };
    raw.services = [];
    raw.feeds = {};
    writeFileSync(join(repoRoot, 'aios.config.json'), JSON.stringify(raw));
    const options = { repoRoot, dataDir, hosted: true, env: { AIOS_EMBED_MODEL: 'off', OLLAMA_HOST: 'http://127.0.0.1:9' } };
    const runtime = createRuntime(options);
    await runtime.orchestratorFor('roman').run({ text: 'Orchid only Roman should see', source: 'text', route: 'deterministic' }, () => undefined, new AbortController().signal);
    await runtime.orchestratorFor('jansen').run({ text: 'Tell Roman the demo is ready', source: 'text', route: 'deterministic' }, () => undefined, new AbortController().signal);
    const restarted = createRuntime(options);
    expect(restarted.memory.list({ tier: 'working', actor: 'roman' }).some((record) => record.text.includes('Orchid'))).toBe(true);
    expect(restarted.memory.list({ tier: 'working', actor: 'jansen' }).some((record) => record.text.includes('Orchid'))).toBe(false);
    expect(restarted.memory.list({ tier: 'episodic', actor: 'roman' })).toEqual([]);
    expect(restarted.memory.list({ tier: 'episodic', actor: 'jansen' })).toHaveLength(1);
    const result = await restarted.gateway.request({ tool: 'memory.search', args: { query: 'Orchid', actor: 'jansen' }, runId: 'privacy-check' });
    expect(result.status).toBe('ok');
    expect(JSON.stringify(result)).not.toContain('only Roman should see');
    const status = await runtime.status('jansen');
    expect(status.audit.every((entry) => entry.argsPreview === undefined && entry.detail === undefined)).toBe(true);
    const failure = vi.spyOn(runtime.memory, 'save').mockImplementation(() => { throw new Error('disk full'); });
    const notSaved = await runtime.gateway.request({ tool: 'memory.write', args: { text: 'Must not acknowledge a failed save', tier: 'semantic' }, runId: 'failed-save' });
    expect(notSaved.status).toBe('error');
    failure.mockRestore();
  });
});

describe('account profile', () => {
  it('persists independent editable profiles and uses only the speaker profile in context', () => {
    const file = join(temp(), 'profiles.json');
    const profiles = new ProfileStore(members, file);
    expect(profiles.get('roman')?.responsibilities).toContain('engineering');
    expect(profiles.get('jansen')?.responsibilities).toContain('Sales');
    const saved = profiles.update('roman', { callsign: 'Roman', responsibilities: 'Product', focus: 'Ship CRM onboarding', assistantStyle: 'Give short action lists' });
    const reloaded = new ProfileStore(members, file);
    expect(reloaded.get('roman')).toEqual(saved);
    expect(reloaded.get('jansen')?.focus).toBe('');
    expect(reloaded.get('stranger')).toBeNull();
    expect(() => reloaded.update('stranger', saved)).toThrow();
    const config = loadConfig(join(__dirname, '..'));
    expect(teamContext({ config, actor: members[0], profiles })).toContain('Ship CRM onboarding');
    expect(teamContext({ config, actor: members[1], profiles })).not.toContain('Ship CRM onboarding');
    expect(MemberProfileUpdateSchema.safeParse({ ...saved, memberId: 'jansen' }).success).toBe(false);
    expect(MemberProfileUpdateSchema.safeParse({ callsign: '', responsibilities: '', focus: '', assistantStyle: '' }).success).toBe(false);
  });
});
