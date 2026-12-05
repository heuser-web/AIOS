import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Bm25Index } from './bm25';
import { reciprocalRankFusion } from './rrf';
import { SemanticIndex } from './semantic';
import { tokenize } from './tokenize';
import {
  MEMORY_TIERS,
  MemoryRecordSchema,
  type Embedder,
  type MemoryHit,
  type MemoryRecord,
  type MemoryRecordInput,
  type MemoryTier,
  type SearchOptions,
  type SemanticEmbedder,
} from './types';
import { HashedNgramEmbedder, VectorIndex } from './vector';
import { memoryVisibleTo } from './visibility';

export interface MemoryStoreOptions {
  /** JSON file for persisted records; null keeps everything in memory. */
  filePath?: string | null;
  embedder?: Embedder;
  /** Neural embedder (a local Ollama model) used by `searchAsync` while it answers. */
  semantic?: SemanticEmbedder | null;
  /** Where neural vectors are cached between restarts; null keeps them in memory. */
  semanticCachePath?: string | null;
  /** Which records survive a restart (default: the episodic tier). Seeds and archival chunks are rebuilt at boot. */
  persist?: (record: MemoryRecord) => boolean;
  maxEpisodic?: number;
}

interface PersistedFile {
  version: 1;
  records: unknown[];
}

/**
 * Five-tier memory with hybrid retrieval: BM25 keyword ranking and cosine vector
 * ranking, fused by reciprocal rank. Every hit reports both ranks so the HUD can
 * show *why* a memory surfaced.
 */
export class MemoryStore {
  private readonly records = new Map<string, MemoryRecord>();
  private readonly keyword = new Bm25Index();
  private readonly vector: VectorIndex;
  private readonly semantic: SemanticIndex | null;
  private readonly filePath: string | null;
  private readonly persist: (record: MemoryRecord) => boolean;
  private readonly maxEpisodic: number;

  constructor(options: MemoryStoreOptions = {}) {
    this.filePath = options.filePath ?? null;
    this.vector = new VectorIndex(options.embedder ?? new HashedNgramEmbedder());
    this.semantic = options.semantic ? new SemanticIndex(options.semantic, options.semanticCachePath ?? null) : null;
    this.persist = options.persist ?? ((record) => record.tier === 'episodic');
    this.maxEpisodic = options.maxEpisodic ?? 500;
  }

  /** The vector retriever searches use right now: the neural model once it has embedded everything. */
  get embedderId(): string {
    return this.semantic?.ready ? this.semantic.embedder.id : this.vector.embedder.id;
  }

  /** Embeds records the neural model has not seen (run at boot, in the background). */
  warmSemantic(): Promise<boolean> {
    return this.semantic ? this.semantic.sync() : Promise.resolve(false);
  }

  get size(): number {
    return this.records.size;
  }

  /** Loads persisted tiers. Invalid or foreign rows are skipped, never trusted. */
  load(): number {
    if (!this.filePath || !existsSync(this.filePath)) return 0;
    let loaded = 0;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<PersistedFile>;
      for (const row of Array.isArray(parsed.records) ? parsed.records : []) {
        const result = MemoryRecordSchema.safeParse(row);
        if (result.success && this.persist(result.data)) {
          this.index(result.data);
          loaded += 1;
        }
      }
    } catch {
      // A corrupt file must not take memory down; it is rewritten on the next save.
    }
    return loaded;
  }

  upsert(input: MemoryRecordInput): MemoryRecord {
    const record = MemoryRecordSchema.parse(input);
    this.index(record);
    if (record.tier === 'episodic') this.trimEpisodic();
    return record;
  }

  remove(id: string): boolean {
    if (!this.records.has(id)) return false;
    this.records.delete(id);
    this.keyword.remove(id);
    this.vector.remove(id);
    this.semantic?.remove(id);
    return true;
  }

  get(id: string): MemoryRecord | undefined {
    return this.records.get(id);
  }

  list(filter: { tier?: MemoryTier; project?: string; limit?: number; actor?: string | null } = {}): MemoryRecord[] {
    const rows = [...this.records.values()].filter(
      (r) => (!filter.tier || r.tier === filter.tier) && (!filter.project || r.project === filter.project) && (!('actor' in filter) || memoryVisibleTo(r, filter.actor)),
    );
    rows.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1));
    return filter.limit ? rows.slice(0, filter.limit) : rows;
  }

  counts(filter: { actor?: string | null } = {}): Record<MemoryTier, number> {
    const counts = Object.fromEntries(MEMORY_TIERS.map((tier) => [tier, 0])) as Record<MemoryTier, number>;
    for (const record of this.records.values()) if (!('actor' in filter) || memoryVisibleTo(record, filter.actor)) counts[record.tier] += 1;
    return counts;
  }

  /** In-process hybrid retrieval: BM25 and hashed n-gram vectors, fused by reciprocal rank. */
  search(query: string, options: SearchOptions = {}): MemoryHit[] {
    const { limit, depth, accept } = this.plan(options);
    const keywordIds = this.keyword.search(tokenize(query), depth, accept).map((hit) => hit.id);
    const vectorIds = this.vector.search(query, depth, accept).map((hit) => hit.id);
    return this.fuse([keywordIds, vectorIds], limit);
  }

  /**
   * Retrieval by meaning while the neural embedder answers: its cosine ranking is
   * fused with only those BM25 hits that contain every query term. Exact terms
   * (CRM_AI_PROVIDER, byProfile) still win, but a paraphrase no longer loses to
   * stray keyword overlap. Falls back to `search` when the model is unavailable.
   */
  async searchAsync(query: string, options: SearchOptions = {}): Promise<MemoryHit[]> {
    if (!this.semantic) return this.search(query, options);
    const { limit, depth, accept } = this.plan(options);
    const neural = await this.semantic.search(query, depth, accept);
    if (!neural) return this.search(query, options);
    const terms = [...new Set(tokenize(query))];
    const exactIds = this.keyword.search(terms, depth, accept).map((hit) => hit.id).filter((id) => {
      const record = this.records.get(id);
      if (!record) return false;
      const have = new Set(tokenize(indexText(record)));
      return terms.every((term) => have.has(term));
    });
    return this.fuse([exactIds, neural.map((hit) => hit.id)], limit);
  }

  private plan(options: SearchOptions): { limit: number; depth: number; accept: (id: string) => boolean } {
    const limit = options.limit ?? 6;
    const depth = Math.max(limit, options.depth ?? 24);
    const tiers = options.tiers ? new Set(options.tiers) : null;
    const accept = (id: string) => {
      const record = this.records.get(id);
      if (!record) return false;
      if (tiers && !tiers.has(record.tier)) return false;
      if (options.project && record.project !== options.project) return false;
      if ('actor' in options && !memoryVisibleTo(record, options.actor)) return false;
      return true;
    };
    return { limit, depth, accept };
  }

  private fuse(rankings: [keyword: string[], vector: string[]], limit: number): MemoryHit[] {
    const fused = reciprocalRankFusion(rankings).slice(0, limit);
    const best = fused[0]?.score ?? 1;
    return fused.flatMap((entry) => {
      const record = this.records.get(entry.id);
      if (!record) return [];
      return [{
        record,
        score: entry.score,
        relevance: Math.round((entry.score / best) * 1000) / 1000,
        ranks: { keyword: entry.ranks[0] ?? null, vector: entry.ranks[1] ?? null },
      }];
    });
  }

  /** Atomically writes the persisted tiers (temp file + rename). */
  save(): void {
    if (!this.filePath) return;
    const records = [...this.records.values()].filter((r) => this.persist(r));
    const payload: PersistedFile = { version: 1, records };
    mkdirSync(dirname(this.filePath), { recursive: true });
    const temp = `${this.filePath}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(payload), 'utf8');
    renameSync(temp, this.filePath);
  }

  private index(record: MemoryRecord): void {
    this.records.set(record.id, record);
    const text = indexText(record);
    this.keyword.add(record.id, tokenize(text));
    this.vector.add(record.id, text);
    this.semantic?.set(record.id, text);
  }

  private trimEpisodic(): void {
    const episodic = this.list({ tier: 'episodic' });
    for (const stale of episodic.slice(this.maxEpisodic)) this.remove(stale.id);
  }
}

function indexText(record: MemoryRecord): string {
  return [record.title ?? '', record.text, record.tags.join(' '), record.project ?? ''].join(' ');
}
