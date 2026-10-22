import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BrainEventSchema, createRuntime, type BrainEvent } from '@aios/agents';

/**
 * Hermetic end-to-end run on a throwaway project, so the whole loop is verified on
 * any machine: plan → recall → env scan → drafted patch → policy gate → approved
 * test run → second gate → patch applied → kill switch.
 */
const root = mkdtempSync(join(tmpdir(), 'aios-fixture-'));
const project = join(root, 'demo-app');
afterAll(() => rmSync(root, { recursive: true, force: true }));

mkdirSync(join(project, 'src'), { recursive: true });
writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'demo-app', private: true, scripts: { test: 'node run-tests.mjs' } }, null, 2));
writeFileSync(join(project, 'run-tests.mjs'), "console.log('✔ adds numbers (0.1ms)');\nconsole.log('✔ formats dates (0.2ms)');\nconsole.log('ℹ tests 2');\nconsole.log('ℹ pass 2');\nconsole.log('ℹ fail 0');\nconsole.log('ℹ duration_ms 12.5');\n");
writeFileSync(join(project, 'src', 'config.ts'), "const env = process.env;\n// DEMO_MODE switches between local and hosted.\nexport const mode = env.DEMO_MODE ?? 'local';\nexport const key = process.env.DEMO_API_KEY;\n");
writeFileSync(join(project, '.env.example'), 'EXISTING_KEY=\n');
writeFileSync(join(project, 'README.md'), '# Demo app\n\nThe demo app launches on 2026-12-01 and keeps every secret in the vault.\n');
mkdirSync(join(project, '.planning'), { recursive: true });
writeFileSync(join(project, '.planning', 'STATE.md'), '---\nmilestone_name: Demo launch\nstatus: executing\nprogress:\n  percent: 40\n---\n\n## Key Dates\n\n- Launch: 2026-12-01\n\n**Stopped At:** Next: wire the hosted mode.\n');
execFileSync('git', ['init', '-q'], { cwd: project });
execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'add', '--', 'package.json', 'run-tests.mjs', 'src/config.ts', '.env.example', 'README.md', '.planning/STATE.md'], { cwd: project });
execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'init'], { cwd: project });
writeFileSync(join(root, 'aios.config.json'), JSON.stringify({
  owner: 'Tester',
  callsign: 'Chief',
  projects: [{
    id: 'demo', name: 'Demo', path: project, tagline: 'Fixture project', accent: '#00F0FF',
    docs: ['README.md', '.planning/STATE.md'], planning: ['.planning/STATE.md'],
    tests: { cwd: '.', script: 'test', label: 'Unit suite' }, env: { template: '.env.example', scan: ['src'] },
  }],
  services: [],
}));

const runtime = createRuntime({ repoRoot: root, env: { OLLAMA_HOST: 'http://127.0.0.1:9', PATH: process.env.PATH } });

async function run(text: string): Promise<BrainEvent[]> {
  const events: BrainEvent[] = [];
  await runtime.orchestrator.run({ text, source: 'text' }, (e) => events.push(BrainEventSchema.parse(e)), new AbortController().signal);
  return events;
}
async function decide(event: BrainEvent | undefined, decision: 'approve' | 'deny'): Promise<BrainEvent[]> {
  if (event?.type !== 'approval') throw new Error('no approval card');
  const events: BrainEvent[] = [];
  await runtime.orchestrator.decide({ approvalId: event.approval.id, argsHash: event.approval.argsHash, decision, source: 'click' }, (e) => events.push(BrainEventSchema.parse(e)), new AbortController().signal);
  return events;
}
const said = (events: BrainEvent[]) => events.flatMap((e) => (e.type === 'say' ? [e.text] : [])).join(' ');

describe('orchestrator end to end (fixture project, no model online)', () => {
  it('runs the neural diagnostic through the gate and the approved suite', async () => {
    const first = await run('Run the neural diagnostic');
    const kinds = new Set(first.map((e) => e.type));
    for (const kind of ['run', 'lobe', 'route', 'step', 'memory', 'artifact', 'approval', 'say', 'done']) expect(kinds.has(kind as BrainEvent['type'])).toBe(true);
    expect(first.some((e) => e.type === 'artifact' && e.artifact.kind === 'diff' && e.artifact.body.includes('+DEMO_API_KEY='))).toBe(true);
    expect(said(first)).toMatch(/authorization/);
    const approval = first.find((e) => e.type === 'approval');
    const second = await decide(approval, 'approve');
    expect(said(second)).toMatch(/All 2 of 2 Demo tests pass/);
    const steps = second.filter((e) => e.type === 'step').map((e) => (e.type === 'step' ? e.step : null));
    expect(steps.some((s) => s?.title.startsWith('Neural diagnostic') && s.status === 'done')).toBe(true);
    expect(second.some((e) => e.type === 'log' && e.line.includes('ℹ pass 2'))).toBe(true);
  }, 30_000);

  it('applies the drafted patch only after a second authorization', async () => {
    const before = readFileSync(join(project, '.env.example'), 'utf8');
    const gate = await run('apply the patch to demo');
    expect(readFileSync(join(project, '.env.example'), 'utf8')).toBe(before);
    const applied = await decide(gate.find((e) => e.type === 'approval'), 'approve');
    expect(said(applied)).toMatch(/Applied/);
    const after = readFileSync(join(project, '.env.example'), 'utf8');
    expect(after).toContain('DEMO_API_KEY=');
    expect(after).toContain('# DEMO_MODE=local');
    expect(after).toContain('DEMO_MODE switches between local and hosted.');
  }, 30_000);

  it('denial runs nothing; the kill switch blocks everything', async () => {
    const gate = await run('run the demo tests');
    const denied = await decide(gate.find((e) => e.type === 'approval'), 'deny');
    expect(said(denied)).toMatch(/nothing ran/i);
    expect(denied.some((e) => e.type === 'log')).toBe(false);
    runtime.gateway.killSwitch.engage('test');
    expect(said(await run('brief me'))).toMatch(/kill switch is engaged/);
    runtime.gateway.killSwitch.release();
    expect(said(await run("brief me"))).toMatch(/Demo has no sales numbers or kill-criterion date on file/);
  }, 30_000);

  it('remembers notes and recalls them through hybrid retrieval', async () => {
    await run('Remember that the hosted mode ships after the launch');
    const recall = await run('What do you remember about hosted mode?');
    const memory = recall.find((e) => e.type === 'memory');
    expect(memory?.type === 'memory' && memory.hits[0]?.text).toContain('hosted mode ships after the launch');
  }, 30_000);
});
