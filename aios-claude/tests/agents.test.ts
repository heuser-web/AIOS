import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { BrainEventSchema, CommandRequestSchema, DecisionRequestSchema, ModelRouter, modelDisplayName, parseTestSummary, planCommits, reviewFindings, shellQuote } from '@aios/agents';
import { SessionBudget } from '@aios/policies';

describe('test summaries', () => {
  it('reads node:test, vitest, jest and tsc output', () => {
    expect(parseTestSummary('✔ ok\nℹ tests 193\nℹ pass 193\nℹ fail 0\nℹ duration_ms 5534.26\n', 0)).toMatchObject({ framework: 'node:test', ok: true, total: 193, passed: 193, failed: 0, durationMs: 5534 });
    expect(parseTestSummary('✖ crm dates (1.2ms)\nℹ tests 10\nℹ pass 9\nℹ fail 1\n', 1)).toMatchObject({ framework: 'node:test', ok: false, failed: 1, failures: ['crm dates'] });
    expect(parseTestSummary(' Test Files  9 passed (9)\n      Tests  2 failed | 81 passed (83)\n   Duration  2.31s\n', 1)).toMatchObject({ framework: 'vitest', failed: 2, passed: 81, total: 83, durationMs: 2310 });
    expect(parseTestSummary('Tests:       1 failed, 11 passed, 12 total\nTime:        2.3 s\n', 1)).toMatchObject({ framework: 'jest', failed: 1, passed: 11, total: 12 });
    expect(parseTestSummary("src/a.ts(3,1): error TS2322: Type 'x' is not assignable.\n", 2)).toMatchObject({ framework: 'tsc', failed: 1 });
  });
});

describe('commit planning', () => {
  it('groups by area, stages explicit paths only, and flags secrets/tooling/media', () => {
    const plan = planCommits([
      { path: 'server/index.js', kind: 'modified' },
      { path: 'server/data/daily-events.json', kind: 'modified' },
      { path: 'src/App.jsx', kind: 'modified' },
      { path: 'src/ui/', kind: 'untracked' },
      { path: 'package.json', kind: 'modified' },
      { path: '.env', kind: 'modified' },
      { path: '.codex/', kind: 'untracked' },
      { path: 'docs/marketing/ig post.png', kind: 'untracked' },
    ]);
    expect(plan.groups.map((g) => g.area)).toEqual(['config', 'server', 'data', 'client']);
    for (const group of plan.groups) {
      expect(group.command.startsWith('git add -- ')).toBe(true);
      expect(group.command).not.toMatch(/\s-A\b|--all|\s\.$/);
    }
    expect(plan.flagged.map((f) => f.area)).toEqual(['secret', 'tooling', 'media']);
    expect(plan.groups.flatMap((g) => g.files.map((f) => f.path))).not.toContain('.env');
    expect(shellQuote("it's a file.ts")).toBe(`'it'\\''s a file.ts'`);
  });
});

describe('review checks', () => {
  it('flags credentials, conflict markers and debug output in added lines', () => {
    const patch = [
      'diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,1 +1,4 @@', ' const x = 1;',
      "+const key = 'sk-ant-api03-abcdefghijklmnopqrstuv';", '+console.log(key);', '+<<<<<<< HEAD',
    ].join('\n');
    const findings = reviewFindings({
      git: { isRepo: true, branch: 'main', upstream: null, ahead: 0, behind: 0, dirty: 1, counts: { modified: 1, added: 0, deleted: 0, renamed: 0, copied: 0, untracked: 0, conflicted: 0, typechange: 0 }, files: [], lastCommit: null, commits30d: 0, remote: null },
      diff: { numstat: [{ path: 'src/a.ts', added: 3, removed: 0 }], patch, truncated: false },
      untracked: [],
    });
    expect(findings.map((f) => f.title)).toEqual(expect.arrayContaining(['Possible credential in added lines', 'Merge conflict markers', 'Debug output added']));
    expect(findings[0]?.severity).toBe('critical');
  });
});

describe('model router', () => {
  it('falls back to deterministic templates when no model is reachable', async () => {
    const router = new ModelRouter({ ollamaHost: 'http://127.0.0.1:9', env: {}, budget: new SessionBudget(0.5) });
    const route = await router.resolve('voice');
    expect(route.route).toMatchObject({ kind: 'deterministic', label: 'DETERMINISTIC · NO MODEL' });
    expect(await router.complete('voice', [{ role: 'user', content: 'hi' }])).toBeNull();
  });

  it('only routes to a cloud key when spend can be capped', async () => {
    const unpriced = new ModelRouter({ ollamaHost: 'http://127.0.0.1:9', env: { AIOS_CLOUD_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test' }, budget: new SessionBudget(0.5) });
    expect((await unpriced.resolve('reason')).route.reason).toMatch(/pricing/);
    const claude = new ModelRouter({ ollamaHost: 'http://127.0.0.1:9', env: { AIOS_CLOUD_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test' }, budget: new SessionBudget(0.5) });
    expect((await claude.resolve('reason')).route).toMatchObject({ kind: 'cloud', model: 'claude-opus-5-5', label: 'CLOUD · CLAUDE OPUS 5.5' });
    expect((await claude.resolve('voice', 'deterministic')).route.kind).toBe('deterministic');
    expect(modelDisplayName('gemma4:12b')).toBe('GEMMA4:12B');
  });

  it('runs voice and code on Gemma 4 26B when it is pulled, and falls back by role when it is not', async () => {
    const pick = async (names: string[]) => {
      const server = createServer((_req, res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ models: names.map((name) => ({ name, capabilities: ['completion', 'thinking'] })) }));
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const { local } = await new ModelRouter({ ollamaHost: host, env: {}, budget: new SessionBudget(0.5) }).status();
        return [local.chatModel, local.codeModel];
      } finally {
        server.close();
      }
    };
    expect(await pick(['gemma4:12b', 'qwen3-coder:latest', 'gemma4:26b-mlx', 'embeddinggemma:300m'])).toEqual(['gemma4:26b-mlx', 'gemma4:26b-mlx']);
    expect(await pick(['gemma4:26b-mlx', 'gemma4-aios:latest'])).toEqual(['gemma4-aios:latest', 'gemma4-aios:latest']);
    expect(await pick(['gemma4:12b', 'qwen3-coder:latest'])).toEqual(['gemma4:12b', 'qwen3-coder:latest']);
  });
});

describe('wire contracts', () => {
  it('validates commands, decisions and events', () => {
    expect(CommandRequestSchema.safeParse({ text: '  brief me ', source: 'voice' }).success).toBe(true);
    expect(CommandRequestSchema.safeParse({ text: '', source: 'voice' }).success).toBe(false);
    expect(CommandRequestSchema.safeParse({ text: 'x'.repeat(4000), source: 'text' }).success).toBe(true);
    expect(CommandRequestSchema.safeParse({ text: 'x'.repeat(4001), source: 'text' }).success).toBe(false);
    expect(DecisionRequestSchema.safeParse({ approvalId: 'apv_123', argsHash: 'not-a-hash', decision: 'approve', source: 'click' }).success).toBe(false);
    expect(BrainEventSchema.safeParse({ type: 'lobe', runId: 'r', lobe: 'coding', intensity: 0.5 }).success).toBe(true);
    expect(BrainEventSchema.safeParse({ type: 'lobe', runId: 'r', lobe: 'spleen', intensity: 0.5 }).success).toBe(false);
    expect(BrainEventSchema.safeParse({ type: 'say', runId: 'r', text: 'x'.repeat(701), priority: 'normal' }).success).toBe(false);
  });
});
