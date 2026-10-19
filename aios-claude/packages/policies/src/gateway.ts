import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { AuditLog } from './audit';
import { hashToolCall } from './hash';
import { KillSwitch } from './kill-switch';
import { previewArgs } from './redact';
import type {
  AnyTool,
  ApprovalCardData,
  ApprovalRecord,
  DenyCode,
  GatewayResult,
  ToolCall,
  ToolContext,
  ToolDefinition,
} from './types';

export interface GatewayOptions {
  killSwitch?: KillSwitch;
  audit?: AuditLog;
  /** How long an approval card stays valid. */
  approvalTtlMs?: number;
  now?: () => number;
}

export interface ExecuteOptions {
  signal?: AbortSignal;
  log?: (line: string) => void;
}

/**
 * Every agent tool call goes through here. Unknown tools are denied, arguments are
 * validated, the kill switch is checked before every side effect, and
 * APPROVAL_REQUIRED tools only run from a pending, unexpired, single-use approval
 * whose hash matches the exact arguments the owner was shown.
 */
export class PolicyGateway {
  readonly killSwitch: KillSwitch;
  readonly audit: AuditLog;
  private readonly tools = new Map<string, AnyTool>();
  private readonly approvals = new Map<string, ApprovalRecord>();
  private readonly ttl: number;
  private readonly now: () => number;

  constructor(options: GatewayOptions = {}) {
    this.killSwitch = options.killSwitch ?? new KillSwitch();
    this.audit = options.audit ?? new AuditLog(null);
    this.ttl = options.approvalTtlMs ?? 10 * 60_000;
    this.now = options.now ?? Date.now;
  }

  register<A extends z.ZodTypeAny, R>(tool: ToolDefinition<A, R>): this {
    if (this.tools.has(tool.name)) throw new Error(`Tool already registered: ${tool.name}`);
    this.tools.set(tool.name, tool as unknown as AnyTool);
    return this;
  }

  list(): Array<Pick<AnyTool, 'name' | 'title' | 'description' | 'tier' | 'risk'>> {
    return [...this.tools.values()].map(({ name, title, description, tier, risk }) => ({ name, title, description, tier, risk }));
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  /** Request a tool call. AUTO and SCOPED run now; APPROVAL_REQUIRED returns a pending card. */
  async request<R = unknown>(call: ToolCall, options: ExecuteOptions = {}): Promise<GatewayResult<R>> {
    const tool = this.tools.get(call.tool);
    if (!tool) {
      this.audit.append({ at: this.now(), runId: call.runId, tool: call.tool, tier: 'UNKNOWN', event: 'denied', detail: 'unknown tool (default deny)' });
      return deny(call.tool, 'unknown_tool', `No tool named "${call.tool}" is registered; unknown tools are denied.`);
    }
    const parsed = tool.args.safeParse(call.args);
    if (!parsed.success) {
      const reason = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'args'}: ${issue.message}`).join('; ');
      this.audit.append({ at: this.now(), runId: call.runId, tool: tool.name, tier: tool.tier, event: 'denied', detail: `invalid args: ${reason}` });
      return deny(tool.name, 'invalid_args', reason);
    }
    this.audit.append({ at: this.now(), runId: call.runId, tool: tool.name, tier: tool.tier, event: 'requested', argsPreview: previewArgs(parsed.data) });
    if (this.killSwitch.engaged) return this.blockedByKillSwitch(tool, call.runId);

    if (tool.tier === 'APPROVAL_REQUIRED') {
      const approval = this.createApproval(tool, parsed.data, call.runId);
      return { status: 'pending_approval', tool: tool.name, approval };
    }
    return this.run<R>(tool, parsed.data, call.runId, options);
  }

  /** Resolve a pending approval. `argsHash` must match what the owner was shown. */
  async decide<R = unknown>(
    approvalId: string,
    decision: 'approve' | 'deny',
    argsHash: string,
    options: ExecuteOptions = {},
  ): Promise<GatewayResult<R>> {
    const record = this.approvals.get(approvalId);
    if (!record) return deny('unknown', 'approval_unknown', 'That approval does not exist (it may predate a restart).');
    const tool = this.tools.get(record.tool);
    if (!tool) return deny(record.tool, 'unknown_tool', 'The approved tool is no longer registered.');
    if (record.status !== 'pending') {
      return deny(record.tool, 'approval_replayed', `This approval was already ${record.status}; decisions are single-use.`);
    }
    if (this.now() > record.expiresAt) {
      record.status = 'expired';
      this.audit.append({ at: this.now(), runId: record.runId, tool: record.tool, tier: tool.tier, event: 'rejected', detail: 'approval expired' });
      return deny(record.tool, 'approval_expired', 'This approval expired before a decision arrived.');
    }
    if (argsHash !== record.argsHash) {
      this.audit.append({ at: this.now(), runId: record.runId, tool: record.tool, tier: tool.tier, event: 'rejected', detail: 'argument hash mismatch' });
      return deny(record.tool, 'approval_mismatch', 'The decision does not match the action that was shown.');
    }
    record.decidedAt = this.now();
    if (decision === 'deny') {
      record.status = 'denied';
      this.audit.append({ at: this.now(), runId: record.runId, tool: record.tool, tier: tool.tier, event: 'rejected', detail: 'denied by owner' });
      return deny(record.tool, 'approval_denied', 'Denied by owner. Nothing ran.');
    }
    if (this.killSwitch.engaged) return this.blockedByKillSwitch(tool, record.runId);
    // Consume before running: a second decision for the same card can never execute twice.
    record.status = 'consumed';
    this.audit.append({ at: this.now(), runId: record.runId, tool: record.tool, tier: tool.tier, event: 'approved', argsPreview: previewArgs(record.args) });
    return this.run<R>(tool, record.args, record.runId, options);
  }

  pending(): ApprovalCardData[] {
    const now = this.now();
    const cards: ApprovalCardData[] = [];
    for (const record of this.approvals.values()) {
      if (record.status === 'pending' && now > record.expiresAt) record.status = 'expired';
      if (record.status === 'pending') cards.push(toCard(record));
    }
    return cards;
  }

  /** Expire every pending approval (used when the kill switch engages). */
  revokeAll(reason: string): number {
    let revoked = 0;
    for (const record of this.approvals.values()) {
      if (record.status !== 'pending') continue;
      record.status = 'expired';
      revoked += 1;
      this.audit.append({ at: this.now(), runId: record.runId, tool: record.tool, tier: 'APPROVAL_REQUIRED', event: 'rejected', detail: reason });
    }
    return revoked;
  }

  private createApproval(tool: AnyTool, args: unknown, runId: string): ApprovalCardData {
    const createdAt = this.now();
    const record: ApprovalRecord = {
      id: `apv_${randomUUID().slice(0, 13)}`,
      tool: tool.name,
      title: tool.title,
      risk: tool.risk,
      effects: tool.effects(args),
      args,
      argsHash: hashToolCall(tool.name, args),
      runId,
      createdAt,
      expiresAt: createdAt + this.ttl,
      status: 'pending',
    };
    this.approvals.set(record.id, record);
    this.audit.append({ at: createdAt, runId, tool: tool.name, tier: tool.tier, event: 'approval_created', argsPreview: previewArgs(args) });
    return toCard(record);
  }

  private async run<R>(tool: AnyTool, args: unknown, runId: string, options: ExecuteOptions): Promise<GatewayResult<R>> {
    const started = this.now();
    const controller = new AbortController();
    const unsubscribe = this.killSwitch.subscribe((state) => {
      if (state.engaged) controller.abort(new Error('Kill switch engaged'));
    });
    const forward = () => controller.abort(options.signal?.reason ?? new Error('Cancelled'));
    if (options.signal?.aborted) forward();
    options.signal?.addEventListener('abort', forward, { once: true });
    const ctx: ToolContext = { runId, signal: controller.signal, log: options.log ?? (() => undefined) };
    try {
      const result = (await tool.run(args, ctx)) as R;
      const durationMs = this.now() - started;
      this.audit.append({ at: this.now(), runId, tool: tool.name, tier: tool.tier, event: 'executed', detail: `${durationMs} ms` });
      return { status: 'ok', tool: tool.name, result, durationMs };
    } catch (error) {
      const durationMs = this.now() - started;
      const message = error instanceof Error ? error.message : String(error);
      this.audit.append({ at: this.now(), runId, tool: tool.name, tier: tool.tier, event: 'failed', detail: message });
      return { status: 'error', tool: tool.name, error: message, durationMs };
    } finally {
      unsubscribe();
      options.signal?.removeEventListener('abort', forward);
    }
  }

  private blockedByKillSwitch(tool: AnyTool, runId: string): GatewayResult<never> {
    this.audit.append({ at: this.now(), runId, tool: tool.name, tier: tool.tier, event: 'kill_switch', detail: 'blocked: kill switch engaged' });
    return deny(tool.name, 'kill_switch', 'The global kill switch is engaged; nothing executes until it is released.');
  }
}

function deny(tool: string, code: DenyCode, reason: string): GatewayResult<never> {
  return { status: 'denied', tool, code, reason };
}

function toCard(record: ApprovalRecord): ApprovalCardData {
  return {
    id: record.id,
    tool: record.tool,
    title: record.title,
    risk: record.risk,
    effects: record.effects,
    argsHash: record.argsHash,
    runId: record.runId,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
  };
}
