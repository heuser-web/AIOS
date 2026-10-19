import { z } from 'zod';

/**
 * AUTO              read-only; runs immediately (git status, doc search, health checks).
 * SCOPED            reversible and sandboxed to AIOS's own state (outbox, episodic memory).
 * APPROVAL_REQUIRED executes code or touches a real repository; needs a saved, single-use
 *                   decision bound to the exact tool + arguments the owner saw.
 */
export const POLICY_TIERS = ['AUTO', 'SCOPED', 'APPROVAL_REQUIRED'] as const;
export const PolicyTierSchema = z.enum(POLICY_TIERS);
export type PolicyTier = z.infer<typeof PolicyTierSchema>;

export const RiskSchema = z.enum(['low', 'medium', 'high']);
export type Risk = z.infer<typeof RiskSchema>;

export interface ToolContext {
  runId: string;
  signal: AbortSignal;
  /** Streams human-readable progress lines (test output, git output) to the HUD. */
  log: (line: string) => void;
}

export interface ToolDefinition<A extends z.ZodTypeAny = z.ZodTypeAny, R = unknown> {
  name: string;
  title: string;
  description: string;
  tier: PolicyTier;
  risk: Risk;
  args: A;
  /** Exactly what happens if this runs — shown verbatim on the approval card. */
  effects: (args: z.infer<A>) => string[];
  run: (args: z.infer<A>, ctx: ToolContext) => Promise<R>;
}

/** Any tool, with argument types erased for storage in a registry. */
export type AnyTool = ToolDefinition<z.ZodTypeAny, unknown>;

export const ToolCallSchema = z.object({
  tool: z.string().min(1).max(80),
  args: z.unknown(),
  runId: z.string().min(1).max(80),
});
export type ToolCall = z.infer<typeof ToolCallSchema>;

export const ApprovalStatusSchema = z.enum(['pending', 'approved', 'denied', 'expired', 'consumed']);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export interface ApprovalRecord {
  id: string;
  tool: string;
  title: string;
  risk: Risk;
  effects: string[];
  args: unknown;
  argsHash: string;
  runId: string;
  createdAt: number;
  expiresAt: number;
  status: ApprovalStatus;
  decidedAt?: number;
}

/** What the browser is allowed to see about an approval (arguments stay server-side). */
export interface ApprovalCardData {
  id: string;
  tool: string;
  title: string;
  risk: Risk;
  effects: string[];
  argsHash: string;
  runId: string;
  createdAt: number;
  expiresAt: number;
}

export type DenyCode =
  | 'unknown_tool'
  | 'invalid_args'
  | 'kill_switch'
  | 'budget'
  | 'approval_unknown'
  | 'approval_expired'
  | 'approval_replayed'
  | 'approval_mismatch'
  | 'approval_denied';

export type GatewayResult<R = unknown> =
  | { status: 'ok'; tool: string; result: R; durationMs: number }
  | { status: 'pending_approval'; tool: string; approval: ApprovalCardData }
  | { status: 'denied'; tool: string; code: DenyCode; reason: string }
  | { status: 'error'; tool: string; error: string; durationMs: number };

export interface AuditEntry {
  at: number;
  runId: string;
  tool: string;
  tier: PolicyTier | 'UNKNOWN';
  event: 'requested' | 'executed' | 'failed' | 'denied' | 'approval_created' | 'approved' | 'rejected' | 'kill_switch';
  detail?: string;
  argsPreview?: string;
}
