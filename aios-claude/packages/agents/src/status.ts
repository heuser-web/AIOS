import { z } from 'zod';
import { MemoryTierSchema } from '@aios/memory/types';
import { ApprovalCardSchema, LobeSchema, ModelRouteSchema, PolicyTierSchema } from './events';
import { TeamMemberInfoSchema } from './team';

/** /api/system response contract (isomorphic; validated by the HUD). */

export const RoutineInfoSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  lobe: LobeSchema,
  intervalMs: z.number(),
  enabled: z.boolean(),
  running: z.boolean(),
  runs: z.number(),
  lastRunAt: z.number().nullable(),
  lastStatus: z.enum(['ok', 'warn', 'error', 'skipped']).nullable(),
  lastSummary: z.string().nullable(),
  lastDurationMs: z.number().nullable(),
  nextRunAt: z.number().nullable(),
});
export type RoutineInfoData = z.infer<typeof RoutineInfoSchema>;

export const SystemStatusSchema = z.object({
  bootId: z.string(),
  startedAt: z.number(),
  owner: z.string(),
  callsign: z.string(),
  killSwitch: z.object({ engaged: z.boolean(), reason: z.string().nullable(), since: z.number().nullable() }),
  router: z.object({
    local: z.object({ available: z.boolean(), host: z.string(), models: z.array(z.string()), chatModel: z.string().nullable(), codeModel: z.string().nullable() }),
    cloud: z.object({ configured: z.boolean(), provider: z.string().nullable(), model: z.string().nullable(), note: z.string() }),
    defaultRoute: ModelRouteSchema,
    lastRoute: ModelRouteSchema.nullable(),
    usage: z.object({ usd: z.number(), calls: z.number(), cloudInputTokens: z.number(), cloudOutputTokens: z.number(), localInputTokens: z.number(), localOutputTokens: z.number() }),
    budget: z.object({ capUsd: z.number(), spentUsd: z.number(), reservedUsd: z.number(), remainingUsd: z.number() }),
  }),
  memory: z.object({
    counts: z.record(MemoryTierSchema, z.number()),
    embedder: z.string(),
    seeds: z.object({ total: z.number(), verified: z.number() }),
    archival: z.object({ documents: z.number(), chunks: z.number() }),
  }),
  approvals: z.array(ApprovalCardSchema),
  activeRun: z.object({ runId: z.string(), intent: z.string(), startedAt: z.number() }).nullable(),
  routines: z.array(RoutineInfoSchema),
  tools: z.array(z.object({ name: z.string(), title: z.string(), description: z.string(), tier: PolicyTierSchema, risk: z.enum(['low', 'medium', 'high']) })),
  audit: z.array(z.object({ at: z.number(), runId: z.string(), tool: z.string(), tier: z.string(), event: z.string(), detail: z.string().optional(), argsPreview: z.string().optional() })),
  outbox: z.array(z.object({ id: z.string(), project: z.string(), title: z.string(), createdAt: z.number(), applied: z.boolean(), targets: z.array(z.string()) })),
  /** The founders sharing this AIOS; null for a single-owner install. */
  team: z
    .object({
      name: z.string(),
      venture: z.string(),
      hosted: z.boolean(),
      me: z.string().nullable(),
      members: z.array(TeamMemberInfoSchema),
      online: z.array(z.string()),
      /** This Mac's link to the hosted HQ (null when not linked). */
      link: z.object({ url: z.string(), ok: z.boolean(), at: z.number().nullable(), detail: z.string().optional() }).nullable().default(null),
      durable: z.boolean().default(true),
    })
    .nullable()
    .default(null),
  /**
   * What AIOS keeps over time and how it reaches the owner: days in the ledger, open commitments,
   * whether routines run with no HUD open (AIOS_ALWAYS_ON) and which push channels are set.
   */
  insight: z
    .object({
      ledgerDays: z.number(),
      openPromises: z.number(),
      overdue: z.number(),
      alwaysOn: z.boolean(),
      calendar: z.boolean(),
      /** Connected calendars, by name only ("Google · shared “AutoInherit HQ”"). */
      calendars: z.array(z.string()).default([]),
      push: z.array(z.object({ id: z.string(), label: z.string(), trust: z.enum(['private', 'third-party']) })),
    })
    .nullable()
    .default(null),
});
export type SystemStatus = z.infer<typeof SystemStatusSchema>;
