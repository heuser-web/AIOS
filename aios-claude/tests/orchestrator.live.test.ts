import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BrainEventSchema, createRuntime, type BrainEvent } from '@aios/agents';
import { expandHome, loadConfig } from '@aios/portfolio';

/**
 * End-to-end against the owner's real projects (read-only; the approved step runs
 * AutoInherit's unit suite, which writes nothing). AIOS's own state (memory, audit,
 * outbox) goes to a temp dir, so tests never write into the live .aios.
 * Skips when AutoInherit is not on this machine.
 */
const repoRoot = join(__dirname, '..');
const autoinherit = loadConfig(repoRoot).projects.find((p) => p.id === 'autoinherit');
const available = Boolean(autoinherit && existsSync(expandHome(autoinherit.path)));
const print = Boolean(process.env.AIOS_PRINT);

function collector() {
  const events: BrainEvent[] = [];
  const emit = (event: BrainEvent) => {
    events.push(BrainEventSchema.parse(event));
  };
  const said = () => events.filter((e) => e.type === 'say').map((e) => (e as { text: string }).text);
  return { events, emit, said };
}

describe.skipIf(!available)('orchestrator on live data', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'aios-live-'));
  afterAll(() => rmSync(dataDir, { recursive: true, force: true }));
  const runtime = createRuntime({ repoRoot, dataDir, env: { ...process.env, AIOS_CLOUD_PROVIDER: '' } });

  it('verifies curated memories against their sources', () => {
    if (print) console.log('seeds', runtime.seeds, 'archival', runtime.archival);
    expect(runtime.seeds.total).toBeGreaterThan(30);
    expect(runtime.seeds.verified / runtime.seeds.total).toBeGreaterThan(0.9);
    expect(runtime.archival.chunks).toBeGreaterThan(50);
  });

  it('briefs, reports status and audits env drift', async () => {
    for (const text of ['Brief me', 'Status on GoMojo', 'Check env drift in AutoInherit', 'Deadlines', 'How should I commit GoMojo?', 'What do you remember about the kill criterion?']) {
      const { emit, said, events } = collector();
      await runtime.orchestrator.run({ text, source: 'text' }, emit, new AbortController().signal);
      if (print) console.log(`\n> ${text}\n${said().join('\n')}`);
      expect(said().length).toBeGreaterThan(0);
      expect(events.at(-1)?.type).toBe('done');
      for (const line of said()) expect(line.split(/(?<=[.!?])\s+(?=[A-Z“"])/).length).toBeLessThanOrEqual(3);
    }
  }, 120_000);

  it('runs the neural diagnostic through the policy gate and the approved test run', async () => {
    const first = collector();
    await runtime.orchestrator.run({ text: 'Run the neural diagnostic', source: 'demo' }, first.emit, new AbortController().signal);
    const approval = first.events.find((e) => e.type === 'approval');
    if (print) console.log('\n> diagnostic\n' + first.said().join('\n'));
    expect(approval?.type).toBe('approval');
    expect(first.events.some((e) => e.type === 'memory')).toBe(true);
    // The patch only exists while the template still omits keys the code reads; once it has been
    // applied to the repo (the product's whole point) the diagnostic reports a complete template instead.
    const drafted = first.events.some((e) => e.type === 'artifact' && e.artifact.kind === 'diff');
    expect(drafted || /template is already complete/.test(first.said().join(' '))).toBe(true);
    expect(first.events.at(-1)).toMatchObject({ type: 'done', awaiting: 'approval' });
    if (approval?.type !== 'approval') return;

    const second = collector();
    await runtime.orchestrator.decide({ approvalId: approval.approval.id, argsHash: approval.approval.argsHash, decision: 'approve', source: 'click' }, second.emit, new AbortController().signal);
    if (print) console.log('\n> authorize\n' + second.said().join('\n'));
    expect(second.events.some((e) => e.type === 'log')).toBe(true);
    expect(second.said().join(' ')).toMatch(/tests pass|failed|passed/);

    // Replay of the same decision must be refused.
    const replay = collector();
    await runtime.orchestrator.decide({ approvalId: approval.approval.id, argsHash: approval.approval.argsHash, decision: 'approve', source: 'click' }, replay.emit, new AbortController().signal);
    expect(replay.said().join(' ')).toMatch(/single-use|no longer valid|already/);
  }, 240_000);

  it('answers a research question from the docs (local model if online, extractive otherwise)', async () => {
    const { emit, said, events } = collector();
    await runtime.orchestrator.run({ text: 'Research which model the CRM uses for reply drafts in production', source: 'text' }, emit, new AbortController().signal);
    if (print) console.log('\n> research\n' + said().join('\n'), events.find((e) => e.type === 'model'));
    expect(said().join(' ').length).toBeGreaterThan(20);
  }, 120_000);
});
