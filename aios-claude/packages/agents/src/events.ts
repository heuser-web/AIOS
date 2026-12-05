import { z } from 'zod';
import { MemoryTierSchema } from '@aios/memory/types';
import { TeamMessageSchema } from './team';

/**
 * The neural bus contract. Every event the orchestrator emits, and every request
 * the HUD sends, is validated against these schemas on both sides of the wire.
 * Isomorphic: no Node imports.
 */

export const LOBES = ['orchestrator', 'coding', 'research', 'memory', 'operations'] as const;
export const LobeSchema = z.enum(LOBES);
export type Lobe = z.infer<typeof LobeSchema>;

export const LOBE_META: Record<Lobe, { label: string; region: string; worker: string; color: string }> = {
  orchestrator: { label: 'Orchestrator', region: 'Prefrontal cortex', worker: 'Central Orchestrator', color: '#00F0FF' },
  coding: { label: 'Coding', region: 'Left hemisphere', worker: 'Coding Worker', color: '#10B981' },
  research: { label: 'Research', region: 'Right hemisphere', worker: 'Research Worker', color: '#8B5CF6' },
  memory: { label: 'Memory', region: 'Hippocampus · temporal core', worker: '5-Tier Memory', color: '#F59E0B' },
  operations: { label: 'Operations', region: 'Brainstem · cerebellum', worker: 'Operations Daemon', color: '#38BDF8' },
};
export const ALERT_COLOR = '#F43F5E';

export const SYSTEM_STATES = ['IDLE', 'LISTENING', 'THINKING', 'SPEAKING', 'EXECUTING', 'APPROVAL_LOCK'] as const;
export const SystemStateSchema = z.enum(SYSTEM_STATES);
export type SystemState = z.infer<typeof SystemStateSchema>;

export const CommandSourceSchema = z.enum(['voice', 'text', 'palette', 'demo', 'system']);
export type CommandSource = z.infer<typeof CommandSourceSchema>;

export const RoutePreferenceSchema = z.enum(['auto', 'local', 'cloud', 'deterministic']);
export type RoutePreference = z.infer<typeof RoutePreferenceSchema>;

export const PolicyTierSchema = z.enum(['AUTO', 'SCOPED', 'APPROVAL_REQUIRED']);

export const StepStatusSchema = z.enum(['queued', 'running', 'done', 'blocked', 'error', 'skipped']);
export type StepStatus = z.infer<typeof StepStatusSchema>;

export const StepSchema = z.object({
  id: z.string(),
  runId: z.string(),
  parentId: z.string().nullable(),
  lobe: LobeSchema,
  title: z.string().max(200),
  detail: z.string().max(600).optional(),
  status: StepStatusSchema,
  startedAt: z.number(),
  endedAt: z.number().optional(),
  tool: z.string().optional(),
  tier: PolicyTierSchema.optional(),
});
export type Step = z.infer<typeof StepSchema>;

export const MemoryHitSchema = z.object({
  id: z.string(),
  tier: MemoryTierSchema,
  title: z.string().optional(),
  text: z.string(),
  project: z.string().optional(),
  source: z.string().optional(),
  verified: z.boolean().optional(),
  score: z.number(),
  relevance: z.number(),
  ranks: z.object({ keyword: z.number().nullable(), vector: z.number().nullable() }),
});
export type MemoryHitData = z.infer<typeof MemoryHitSchema>;

export const ArtifactKindSchema = z.enum(['diff', 'report', 'log', 'table', 'checklist']);
export const ArtifactSchema = z.object({
  id: z.string(),
  runId: z.string(),
  kind: ArtifactKindSchema,
  title: z.string().max(200),
  project: z.string().optional(),
  body: z.string().max(300_000),
  language: z.string().optional(),
  meta: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  createdAt: z.number(),
});
export type Artifact = z.infer<typeof ArtifactSchema>;

export const ApprovalCardSchema = z.object({
  id: z.string(),
  tool: z.string(),
  title: z.string(),
  risk: z.enum(['low', 'medium', 'high']),
  effects: z.array(z.string()),
  argsHash: z.string().regex(/^[0-9a-f]{64}$/),
  runId: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
  project: z.string().optional(),
  /** What to say to authorize by voice. */
  voicePhrase: z.string(),
});
export type ApprovalCard = z.infer<typeof ApprovalCardSchema>;

export const ModelRouteSchema = z.object({
  kind: z.enum(['local', 'cloud', 'deterministic']),
  provider: z.string(),
  model: z.string(),
  label: z.string(),
  reason: z.string(),
});
export type ModelRoute = z.infer<typeof ModelRouteSchema>;

const runId = z.string().min(1);

export const BrainEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('run'), runId, command: z.string(), intent: z.string(), source: CommandSourceSchema, startedAt: z.number() }),
  z.object({ type: z.literal('phase'), runId, phase: z.enum(['THINKING', 'EXECUTING', 'IDLE']) }),
  z.object({ type: z.literal('lobe'), runId, lobe: LobeSchema, intensity: z.number().min(0).max(1), label: z.string().max(80).optional() }),
  z.object({ type: z.literal('route'), runId, from: LobeSchema, to: LobeSchema }),
  z.object({ type: z.literal('step'), step: StepSchema }),
  z.object({ type: z.literal('log'), runId, stepId: z.string(), line: z.string().max(2000), stream: z.enum(['stdout', 'stderr', 'info']) }),
  z.object({ type: z.literal('memory'), runId, query: z.string(), embedder: z.string(), hits: z.array(MemoryHitSchema) }),
  z.object({ type: z.literal('artifact'), artifact: ArtifactSchema }),
  z.object({ type: z.literal('approval'), approval: ApprovalCardSchema }),
  z.object({ type: z.literal('approval_resolved'), runId, approvalId: z.string(), decision: z.enum(['approved', 'denied', 'expired', 'failed']) }),
  z.object({ type: z.literal('token'), runId, text: z.string().max(4000) }),
  z.object({ type: z.literal('say'), runId, text: z.string().max(700), detail: z.string().max(6000).optional(), priority: z.enum(['normal', 'interrupt']) }),
  z.object({ type: z.literal('model'), runId, route: ModelRouteSchema }),
  z.object({ type: z.literal('cost'), runId, usd: z.number().nonnegative(), inputTokens: z.number(), outputTokens: z.number(), model: z.string(), local: z.boolean() }),
  z.object({ type: z.literal('error'), runId, message: z.string().max(1000), recoverable: z.boolean() }),
  z.object({ type: z.literal('done'), runId, ok: z.boolean(), durationMs: z.number(), awaiting: z.literal('approval').optional() }),
]);
export type BrainEvent = z.infer<typeof BrainEventSchema>;
export type BrainEventType = BrainEvent['type'];

/** Server push channel (SSE): background routines, proactive interrupts, global state. */
export const PushEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), at: z.number(), bootId: z.string() }),
  z.object({
    type: z.literal('routine'),
    routine: z.string(),
    title: z.string(),
    status: z.enum(['ok', 'warn', 'error', 'skipped']),
    summary: z.string().max(300),
    durationMs: z.number(),
    at: z.number(),
    lobe: LobeSchema,
  }),
  z.object({
    type: z.literal('interrupt'),
    id: z.string(),
    text: z.string().max(400),
    severity: z.enum(['info', 'warn', 'critical']),
    at: z.number(),
    lobe: LobeSchema.optional(),
  }),
  z.object({ type: z.literal('kill_switch'), engaged: z.boolean(), reason: z.string().nullable(), at: z.number() }),
  z.object({ type: z.literal('approvals'), pending: z.array(ApprovalCardSchema) }),
  z.object({ type: z.literal('heartbeat'), at: z.number() }),
  // The founders' channel: a message posted, an ask closed or reopened; who has a HUD open.
  z.object({ type: z.literal('team'), change: z.enum(['posted', 'done', 'reopened']), message: TeamMessageSchema }),
  z.object({ type: z.literal('presence'), online: z.array(z.string()) }),
]);
export type PushEvent = z.infer<typeof PushEventSchema>;

export const CommandRequestSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  source: CommandSourceSchema,
  callsign: z.string().trim().min(1).max(24).optional(),
  route: RoutePreferenceSchema.optional(),
});
export type CommandRequest = z.infer<typeof CommandRequestSchema>;

export const DecisionRequestSchema = z.object({
  approvalId: z.string().min(4).max(64),
  argsHash: z.string().regex(/^[0-9a-f]{64}$/),
  decision: z.enum(['approve', 'deny']),
  source: z.enum(['voice', 'click', 'text']),
  callsign: z.string().trim().min(1).max(24).optional(),
});
export type DecisionRequest = z.infer<typeof DecisionRequestSchema>;

export const KillRequestSchema = z.object({ engaged: z.boolean(), reason: z.string().max(120).optional() });
export const CancelRequestSchema = z.object({ runId: z.string().min(1).max(80).optional() });

export const TtsRequestSchema = z.object({
  text: z.string().trim().min(1).max(700),
  voice: z.string().max(60).optional(),
  rate: z.number().int().min(120).max(260).optional(),
});
export type TtsRequest = z.infer<typeof TtsRequestSchema>;

export const MemorySearchRequestSchema = z.object({
  query: z.string().trim().min(1).max(300),
  tiers: z.array(MemoryTierSchema).optional(),
  project: z.string().max(60).optional(),
  limit: z.number().int().min(1).max(30).optional(),
});
