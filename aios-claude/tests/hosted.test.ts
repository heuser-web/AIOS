import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BrainEventSchema, createRuntime, type BrainEvent } from '@aios/agents';

/**
 * The hosted HQ as it runs on Render: no AutoInherit checkout, no shell, no Ollama, two
 * founders. AutoInherit is read through a mocked GitHub; everything else is the real runtime.
 */

const STATE_MD = [
  '---',
  'milestone_name: AutoInherit CRM — Sales Core',
  'status: complete',
  'progress:',
  '  percent: 100',
  '---',
  '# Project State',
  '',
  '## Key Dates',
  '',
  '- Kill-criterion date: 2026-12-14',
  '- First usable sales loop (Phases 18–20): target about 2026-10-24',
  '',
  '## Session Continuity',
  '',
  '**Stopped At:** Milestone v2.0 (Sales Core) complete. Next: the founders import the real lead list. Counsel items stay open.',
].join('\n');
const README_MD = '# AutoInherit\n\nA digital estate vault.\n\n## The switch\n\nA quorum + timer + veto release to a named fiduciary.\n';

const now = Date.now();
const COMMITS = [
  { sha: 'd5f6b01aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', commit: { message: 'feat(crm): private sales link for a founder\'s own dashboard\n\nbody', author: { name: 'Roman Heuser', date: new Date(now - 2 * 3_600_000).toISOString() } }, author: { login: 'heuser-web' } },
  { sha: 'ca53d47bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', commit: { message: 'Add CRM workstream', author: { name: 'Jansen Whistler', date: new Date(now - 3 * 86_400_000).toISOString() } }, author: null },
];
const PULLS = [{ number: 4, title: 'CRM: sales link to production', user: { login: 'heuser-web' }, head: { ref: 'CRM' }, draft: false, updated_at: new Date(now - 3_600_000).toISOString(), html_url: 'https://github.com/heuser-web/LifeSwitch/pull/4' }];

const requests: string[] = [];
const fakeGithub: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  requests.push(`${url.pathname}${url.search}`);
  const auth = new Headers(init?.headers).get('authorization');
  if (auth !== 'Bearer test-token') return new Response('{"message":"Bad credentials"}', { status: 401 });
  if (url.pathname === '/repos/heuser-web/LifeSwitch/commits') return Response.json(COMMITS);
  if (url.pathname === '/repos/heuser-web/LifeSwitch/pulls') return Response.json(PULLS);
  const file = decodeURIComponent(url.pathname.replace('/repos/heuser-web/LifeSwitch/contents/', ''));
  if (url.searchParams.get('ref') !== 'CRM') return new Response('', { status: 404 });
  if (file === '.planning/workstreams/crm/STATE.md') return new Response(STATE_MD);
  if (file === 'README.md') return new Response(README_MD);
  return new Response('{"message":"Not Found"}', { status: 404 });
};

// The real config, with AutoInherit moved off this machine: exactly what the server sees.
const repoRoot = mkdtempSync(join(tmpdir(), 'aios-hosted-repo-'));
const dataDir = mkdtempSync(join(tmpdir(), 'aios-hosted-data-'));
const config = JSON.parse(readFileSync(join(__dirname, '..', 'aios.config.json'), 'utf8')) as { projects: Array<{ id: string; path: string }> };
config.projects.find((p) => p.id === 'autoinherit')!.path = '/nonexistent/AutoInherit';
writeFileSync(join(repoRoot, 'aios.config.json'), JSON.stringify(config));
afterAll(() => {
  rmSync(repoRoot, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
});

const runtime = createRuntime({
  repoRoot,
  dataDir,
  hosted: true,
  fetchImpl: fakeGithub,
  env: { PATH: process.env.PATH, OLLAMA_HOST: 'http://127.0.0.1:9', AIOS_EMBED_MODEL: 'off', GITHUB_TOKEN: 'test-token' },
});

async function ask(member: string, text: string, callsign = member === 'roman' ? 'Boss' : 'Jansen'): Promise<{ said: string; events: BrainEvent[] }> {
  const events: BrainEvent[] = [];
  await runtime.orchestratorFor(member).run({ text, source: 'text', callsign }, (e) => events.push(BrainEventSchema.parse(e)), new AbortController().signal);
  return { said: events.filter((e) => e.type === 'say').map((e) => (e as { text: string }).text).join(' '), events };
}

describe('hosted HQ (no checkout, two founders, GitHub mirror)', () => {
  it('has no repository tools at all: nothing can run git or npm on the server', () => {
    const tools = runtime.gateway.list().map((t) => t.name);
    for (const name of ['git.status', 'git.diff', 'env.scan', 'env.draft_patch', 'patch.check', 'patch.apply', 'tests.run']) expect(tools).not.toContain(name);
    expect(tools).toEqual(expect.arrayContaining(['portfolio.snapshot', 'sales.snapshot', 'memory.search', 'team.post', 'team.read']));
    expect(runtime.portfolio.allowedRoots()).toEqual([]);
  });

  it('reads AutoInherit through GitHub: branch, commits, pull requests, planning and dates', async () => {
    await runtime.ready;
    const snapshot = await runtime.portfolio.snapshot(true);
    const ls = snapshot.projects.find((p) => p.id === 'autoinherit')!;
    expect(ls.exists).toBe(false);
    expect(ls.path).toBe('github.com/heuser-web/LifeSwitch (CRM)');
    expect(ls.github?.ok).toBe(true);
    expect(ls.git?.branch).toBe('CRM');
    expect(ls.git?.lastCommit?.short).toBe('d5f6b01');
    expect(ls.git?.dirty).toBe(0);
    expect(ls.github?.pulls[0]?.number).toBe(4);
    expect(ls.planning[0]?.milestone).toBe('AutoInherit CRM — Sales Core');
    expect(snapshot.deadlines.map((d) => d.label)).toEqual(expect.arrayContaining(['Kill-criterion date']));
    expect(ls.blockers).not.toContain('path not found');
    // Loopback services live on the owner's Mac; the server does not probe them.
    expect(snapshot.services).toEqual([]);
    expect(requests.every((r) => !r.includes('.env'))).toBe(true);
  });

  it('folds the mirrored documents into memory and verifies seeds against them', async () => {
    await runtime.ready;
    expect(runtime.archival.documents).toBeGreaterThanOrEqual(2);
    const arc = runtime.memory.list({ tier: 'archival', project: 'autoinherit' });
    expect(arc.some((r) => r.source?.path === 'github:heuser-web/LifeSwitch@CRM/README.md')).toBe(true);
    const kill = runtime.memory.get('seed:ls-kill-criterion');
    expect(kill?.verified).toBe(true);
    expect(kill?.source?.path).toBe('github:heuser-web/LifeSwitch@CRM/.planning/workstreams/crm/STATE.md');
    // Archived ventures' facts are not planted at all.
    expect(runtime.memory.list({ tier: 'semantic' }).some((r) => r.project === 'gomojo' || r.project === 'goinvesting')).toBe(false);
  });

  it('carries a message from one founder to the other, and reads it back', async () => {
    const posted = await ask('jansen', 'Tell Roman the Henderson firm wants a demo Thursday');
    expect(posted.said).toBe('Sent to Roman, Jansen. It’ll be waiting on the board for Roman.'.replace('’', "'"));
    const message = runtime.team!.list().at(-1)!;
    expect(message).toMatchObject({ from: 'jansen', to: 'roman', kind: 'note', text: 'The Henderson firm wants a demo Thursday', via: 'text' });

    const read = await ask('roman', 'Any messages?');
    expect(read.said).toBe('One new message from Jansen, Boss. Jansen says: The Henderson firm wants a demo Thursday.');
    expect(runtime.team!.lastRead('roman')).toBeGreaterThanOrEqual(message.at);
    expect((await ask('roman', 'Any messages?')).said).toMatch(/^Nothing new from anyone, Boss\. The last note, just now from Jansen: The Henderson firm wants a demo Thursday\.$/);
  });

  it('keeps asks open until done, and puts them first in the brief and in focus', async () => {
    await ask('roman', 'Ask Jansen to send the pilot terms');
    const asks = await ask('jansen', 'What does Roman need from me?');
    expect(asks.said).toMatch(/^One ask waiting on you, Jansen\. The oldest, from Roman just now: Send the pilot terms\./);
    const brief = await ask('jansen', 'Brief me');
    expect(brief.said).toMatch(/^Jansen, (?:\d+|[a-z-]+) days? to AutoInherit's kill criterion, and I can't count conversations until the sales link is connected\. Roman left you one open ask; the latest: Send the pilot terms\./);
    const focus = await ask('jansen', 'What should I focus on today?');
    expect(focus.said).toMatch(/^Today, Jansen: Answer Roman's ask from just now: Send the pilot terms\./);
    const ask_ = runtime.team!.list().find((m) => m.kind === 'ask')!;
    runtime.team!.setDone(ask_.id, 'jansen', true);
    expect((await ask('jansen', 'Any open asks?')).said).toMatch(/^Nothing is waiting on you, Jansen\./);
  });

  it('answers code questions from GitHub, and sends checkout work to the Mac', async () => {
    const shipped = await ask('jansen', 'What shipped this week?');
    expect(shipped.said).toMatch(/^Two commits landed on CRM this week, Jansen; the latest, 2 hours ago, by Roman Heuser: “private sales link for a founder's own dashboard”\. One open pull request; the most recent is “CRM: sales link to production” from heuser-web\.$/);
    const tests = await ask('jansen', 'Run the AutoInherit tests');
    expect(tests.said).toMatch(/^That one runs on Roman's Mac, where the AutoInherit checkout lives, Jansen\./);
    expect(runtime.pendingApprovals()).toEqual([]);
    const status = await ask('roman', 'Status on AutoInherit');
    expect(status.said).toMatch(/^AutoInherit is on CRM on GitHub, with one open pull request; the last commit landed 2 hours ago: “private sales link for a founder's own dashboard”\./);
  });

  it('keeps each founder’s conversation and status their own', async () => {
    const working = runtime.memory.list({ tier: 'working' });
    expect(working.some((r) => r.tags.includes('actor:jansen') && r.text.startsWith('Jansen: '))).toBe(true);
    expect(working.some((r) => r.tags.includes('actor:roman') && r.text.startsWith('Roman: '))).toBe(true);
    expect(working.every((r) => r.tags.some((t) => t.startsWith('actor:')))).toBe(true);
    expect(runtime.orchestratorFor('jansen')).not.toBe(runtime.orchestratorFor('roman'));
    const status = await runtime.status('jansen');
    expect(status.team).toMatchObject({ name: 'AutoInherit HQ', venture: 'autoinherit', hosted: true, me: 'jansen' });
    expect(status.owner).toBe('Jansen');
  });

  it('shares notes either founder teaches, with who taught them', async () => {
    const noted = await ask('jansen', 'Remember that the Henderson firm prefers morning calls');
    expect(noted.said).toBe("Noted, Jansen. Roman's J.A.R.V.I.S. knows it too.");
    const note = runtime.memory.list({ tier: 'semantic' }).find((r) => r.text.includes('Henderson firm prefers morning calls'))!;
    expect(note.title).toBe('Note from Jansen');
    expect(note.tags).toContain('actor:jansen');
  });
});
