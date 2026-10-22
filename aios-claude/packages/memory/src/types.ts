import { z } from 'zod';

/**
 * working     the founder's bounded conversation history (persisted by the app)
 * episodic    what AIOS did: runs, results, decisions (persisted)
 * semantic    facts about your projects, each with a source line
 * procedural  rules and how-tos you work by (never `git add -A`, paper only…)
 * archival    raw document chunks from each project, cited by path:line
 */
export const MEMORY_TIERS = ['working', 'episodic', 'semantic', 'procedural', 'archival'] as const;
export const MemoryTierSchema = z.enum(MEMORY_TIERS);
export type MemoryTier = z.infer<typeof MemoryTierSchema>;

export const MemorySourceSchema = z.object({
  /** Absolute path, or `~/…`. */
  path: z.string().min(1),
  line: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
  /** Exact text that must still appear in the file for the memory to count as verified. */
  quote: z.string().optional(),
});
export type MemorySource = z.infer<typeof MemorySourceSchema>;

export const MemoryRecordSchema = z.object({
  id: z.string().min(1).max(120),
  tier: MemoryTierSchema,
  text: z.string().min(1).max(6000),
  title: z.string().max(200).optional(),
  project: z.string().max(60).optional(),
  tags: z.array(z.string().max(40)).max(24).default([]),
  source: MemorySourceSchema.optional(),
  verified: z.boolean().optional(),
  createdAt: z.number().int().nonnegative(),
});
export type MemoryRecord = z.infer<typeof MemoryRecordSchema>;
export type MemoryRecordInput = z.input<typeof MemoryRecordSchema>;

export interface MemoryHit {
  record: MemoryRecord;
  /** Reciprocal-rank-fusion score. */
  score: number;
  /** 0..1, relative to the best hit in this result set (for display). */
  relevance: number;
  ranks: { keyword: number | null; vector: number | null };
}

export interface SearchOptions {
  /** When supplied, enforce personal-memory ownership before ranking; null is the local untagged owner. */
  actor?: string | null;
  tiers?: readonly MemoryTier[];
  project?: string;
  limit?: number;
  /** Candidates taken from each retriever before fusion. */
  depth?: number;
}

export interface Embedder {
  readonly id: string;
  readonly dims: number;
  embed(text: string): Float32Array;
}

/**
 * A neural embedder that runs out of process (a local Ollama model). Async and
 * batched; vectors must be L2-normalised so a dot product is cosine similarity.
 */
export interface SemanticEmbedder {
  readonly id: string;
  /** Cosine below this means "unrelated" for this model, so empty results stay possible. */
  readonly floor: number;
  embedDocuments(texts: string[]): Promise<Float32Array[]>;
  embedQuery(text: string): Promise<Float32Array>;
}
