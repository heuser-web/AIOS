import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AuditLog, hashToolCall, KillSwitch, PolicyGateway, redactSecrets, SessionBudget, stableStringify, type ToolDefinition } from '@aios/policies';

function gateway(now = () => Date.now()) {
  const audit = new AuditLog(null);
  const killSwitch = new KillSwitch();
  const calls: string[] = [];
  const g = new PolicyGateway({ audit, killSwitch, approvalTtlMs: 1_000, now });
  const read: ToolDefinition<z.ZodObject<{ path: z.ZodString }>, string> = {
    name: 'fs.read', title: 'Read', description: 'read', tier: 'AUTO', risk: 'low',
    args: z.object({ path: z.string() }), effects: ({ path }) => [`reads ${path}`],
    run: async ({ path }) => {
      calls.push(`read:${path}`);
      return `contents of ${path}`;
    },
  };
  const deploy: ToolDefinition<z.ZodObject<{ target: z.ZodString }>, string> = {
    name: 'site.deploy', title: 'Deploy', description: 'deploy', tier: 'APPROVAL_REQUIRED', risk: 'high',
    args: z.object({ target: z.string() }), effects: ({ target }) => [`deploys to ${target}`],
    run: async ({ target }, ctx) => {
      calls.push(`deploy:${target}`);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 30);
        ctx.signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new Error('aborted'));
        });
      });
      return 'deployed';
    },
  };
  g.register(read).register(deploy);
  return { g, audit, killSwitch, calls };
}

describe('policy gateway', () => {
  it('denies unknown tools by default and validates arguments', async () => {
    const { g } = gateway();
    expect(await g.request({ tool: 'shell.exec', args: { cmd: 'rm -rf /' }, runId: 'r1' })).toMatchObject({ status: 'denied', code: 'unknown_tool' });
    expect(await g.request({ tool: 'fs.read', args: { path: 42 }, runId: 'r1' })).toMatchObject({ status: 'denied', code: 'invalid_args' });
  });

  it('runs AUTO tools immediately and audits them', async () => {
    const { g, audit, calls } = gateway();
    const result = await g.request({ tool: 'fs.read', args: { path: 'README.md' }, runId: 'r1' });
    expect(result).toMatchObject({ status: 'ok', result: 'contents of README.md' });
    expect(calls).toEqual(['read:README.md']);
    expect(audit.tail().map((e) => e.event)).toEqual(['executed', 'requested']);
  });

  it('parks APPROVAL_REQUIRED tools behind a hash-bound, single-use card', async () => {
    const { g, calls } = gateway();
    const pending = await g.request({ tool: 'site.deploy', args: { target: 'prod' }, runId: 'r2' });
    expect(pending.status).toBe('pending_approval');
    if (pending.status !== 'pending_approval') return;
    expect(calls).toEqual([]);
    expect(pending.approval.effects).toEqual(['deploys to prod']);
    expect(pending.approval.argsHash).toBe(hashToolCall('site.deploy', { target: 'prod' }));
    expect(g.pending()).toHaveLength(1);

    expect(await g.decide(pending.approval.id, 'approve', hashToolCall('site.deploy', { target: 'staging' }))).toMatchObject({ status: 'denied', code: 'approval_mismatch' });
    expect(calls).toEqual([]);
    expect(await g.decide(pending.approval.id, 'approve', pending.approval.argsHash)).toMatchObject({ status: 'ok', result: 'deployed' });
    expect(calls).toEqual(['deploy:prod']);
    expect(await g.decide(pending.approval.id, 'approve', pending.approval.argsHash)).toMatchObject({ status: 'denied', code: 'approval_replayed' });
    expect(calls).toEqual(['deploy:prod']);
  });

  it('expires approvals and records denials without running anything', async () => {
    let clock = 1_000_000;
    const { g, calls } = gateway(() => clock);
    const a = await g.request({ tool: 'site.deploy', args: { target: 'prod' }, runId: 'r3' });
    const b = await g.request({ tool: 'site.deploy', args: { target: 'prod' }, runId: 'r4' });
    if (a.status !== 'pending_approval' || b.status !== 'pending_approval') throw new Error('expected pending');
    expect(await g.decide(b.approval.id, 'deny', b.approval.argsHash)).toMatchObject({ status: 'denied', code: 'approval_denied' });
    clock += 5_000;
    expect(await g.decide(a.approval.id, 'approve', a.approval.argsHash)).toMatchObject({ status: 'denied', code: 'approval_expired' });
    expect(calls).toEqual([]);
    expect(await g.decide('apv_missing', 'approve', a.approval.argsHash)).toMatchObject({ code: 'approval_unknown' });
  });

  it('kill switch blocks requests and decisions, and aborts running tools', async () => {
    const { g, killSwitch, calls } = gateway();
    const pending = await g.request({ tool: 'site.deploy', args: { target: 'prod' }, runId: 'r5' });
    if (pending.status !== 'pending_approval') throw new Error('expected pending');
    killSwitch.engage('test');
    expect(await g.request({ tool: 'fs.read', args: { path: 'x' }, runId: 'r5' })).toMatchObject({ status: 'denied', code: 'kill_switch' });
    expect(await g.decide(pending.approval.id, 'approve', pending.approval.argsHash)).toMatchObject({ status: 'denied', code: 'kill_switch' });
    killSwitch.release();
    const second = await g.request({ tool: 'site.deploy', args: { target: 'edge' }, runId: 'r6' });
    if (second.status !== 'pending_approval') throw new Error('expected pending');
    const running = g.decide(second.approval.id, 'approve', second.approval.argsHash);
    setTimeout(() => killSwitch.engage('mid-run'), 5);
    expect(await running).toMatchObject({ status: 'error', error: 'aborted' });
    expect(calls).toEqual(['deploy:edge']);
    expect(g.revokeAll('cleanup')).toBe(1);
  });
});

describe('budget, hashing, redaction', () => {
  it('reserves worst case and settles actual spend under a hard cap', () => {
    const budget = new SessionBudget(0.1);
    const settle = budget.reserve(0.06);
    expect(settle).toBeTypeOf('function');
    expect(budget.reserve(0.06)).toBeNull();
    settle?.(0.01);
    expect(budget.snapshot()).toMatchObject({ spentUsd: 0.01, reservedUsd: 0, remainingUsd: 0.09 });
    expect(budget.reserve(0.08)).toBeTypeOf('function');
  });

  it('hashes arguments independently of key order', () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: [3, { f: 1, e: 0 }] } })).toBe(stableStringify({ a: { c: [3, { e: 0, f: 1 }], d: 2 }, b: 1 }));
    expect(hashToolCall('t', { a: 1, b: 2 })).toBe(hashToolCall('t', { b: 2, a: 1 }));
    expect(hashToolCall('t', { a: 1 })).not.toBe(hashToolCall('u', { a: 1 }));
  });

  it('redacts credentials before anything is logged', () => {
    const text = 'ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnop token ghp_abcdefghijklmnopqrstuvwxyz12 mongodb+srv://user:pass@cluster0.mongodb.net/db PASSWORD="hunter2hunter2"';
    const clean = redactSecrets(text);
    expect(clean).not.toMatch(/sk-ant-api03|ghp_abc|user:pass|hunter2/);
    expect(clean).toContain('ANTHROPIC_API_KEY=[redacted]');
  });
});
