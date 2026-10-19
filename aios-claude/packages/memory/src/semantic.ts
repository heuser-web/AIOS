import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ScoredId } from './bm25';
import type { SemanticEmbedder } from './types';
import { cosine } from './vector';

interface CacheFile {
  version: 1;
  model: string;
  vectors: Record<string, string>;
}

const BATCH = 64;
/** After a failed call, stay on the lexical fallback this long before trying the model again. */
const RETRY_MS = 30_000;

/**
 * Neural vectors for memory records, filled in the background and on demand.
 * Vectors are cached on disk by model + text hash, so each text is embedded once
 * across restarts. Any failure (Ollama stopped, model not pulled) reports
 * not-ready and the store falls back to its in-process retrievers.
 */
export class SemanticIndex {
  private readonly vectors = new Map<string, { key: string; vector: Float32Array }>();
  private readonly texts = new Map<string, string>();
  private cache = new Map<string, Float32Array>();
  private inflight: Promise<boolean> | null = null;
  private failedAt = 0;
  private cacheDirty = false;

  constructor(readonly embedder: SemanticEmbedder, private readonly cachePath: string | null = null) {
    this.loadCache();
  }

  /** True once every record has a vector and the last model call succeeded. */
  get ready(): boolean {
    return this.failedAt === 0 && this.pendingIds().length === 0;
  }

  get size(): number {
    return this.vectors.size;
  }

  set(id: string, text: string): void {
    this.texts.set(id, text);
    const key = keyFor(this.embedder.id, text);
    const current = this.vectors.get(id);
    if (current?.key === key) return;
    const cached = this.cache.get(key);
    if (cached) this.vectors.set(id, { key, vector: cached });
    else this.vectors.delete(id);
  }

  remove(id: string): void {
    this.texts.delete(id);
    this.vectors.delete(id);
  }

  /** Embeds every record that has no vector yet. Resolves false if the model is unavailable. */
  async sync(): Promise<boolean> {
    if (this.failedAt && Date.now() - this.failedAt < RETRY_MS) return false;
    if (this.inflight) return this.inflight;
    this.inflight = this.embedPending().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /** Cosine-ranked ids at or above the model's floor; null when the model is unavailable. */
  async search(query: string, limit: number, accept?: (id: string) => boolean): Promise<ScoredId[] | null> {
    if (!(await this.sync())) return null;
    let q: Float32Array;
    try {
      q = await this.embedder.embedQuery(query);
    } catch {
      this.failedAt = Date.now();
      return null;
    }
    const results: ScoredId[] = [];
    for (const [id, { vector }] of this.vectors) {
      if (accept && !accept(id)) continue;
      const score = cosine(q, vector);
      if (score >= this.embedder.floor) results.push({ id, score });
    }
    results.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
    return results.slice(0, limit);
  }

  private pendingIds(): string[] {
    return [...this.texts.keys()].filter((id) => !this.vectors.has(id));
  }

  private async embedPending(): Promise<boolean> {
    try {
      for (;;) {
        const ids = this.pendingIds().slice(0, BATCH);
        if (ids.length === 0) break;
        const texts = ids.map((id) => this.texts.get(id) as string);
        const vectors = await this.embedder.embedDocuments(texts);
        if (vectors.length !== ids.length) throw new Error('embedder returned the wrong number of vectors');
        ids.forEach((id, i) => {
          const key = keyFor(this.embedder.id, texts[i] as string);
          const vector = vectors[i] as Float32Array;
          this.cache.set(key, vector);
          // A record replaced while its batch was in flight keeps waiting for its new text.
          if (this.texts.get(id) === texts[i]) this.vectors.set(id, { key, vector });
        });
        this.cacheDirty = true;
      }
      this.failedAt = 0;
      this.saveCache();
      return true;
    } catch {
      this.failedAt = Date.now();
      this.saveCache();
      return false;
    }
  }

  private loadCache(): void {
    if (!this.cachePath || !existsSync(this.cachePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.cachePath, 'utf8')) as Partial<CacheFile>;
      if (parsed.version !== 1 || parsed.model !== this.embedder.id || !parsed.vectors) return;
      for (const [key, encoded] of Object.entries(parsed.vectors)) {
        const bytes = Buffer.from(encoded, 'base64');
        this.cache.set(key, new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4).slice());
      }
    } catch {
      // A corrupt cache only costs re-embedding; it is rewritten on the next save.
    }
  }

  /** Writes the vectors still in use (temp file + rename), dropping ones for deleted text. */
  private saveCache(): void {
    if (!this.cachePath || !this.cacheDirty) return;
    const live = new Set([...this.vectors.values()].map((v) => v.key));
    const vectors: Record<string, string> = {};
    for (const [key, vector] of this.cache) {
      if (live.has(key)) vectors[key] = Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength).toString('base64');
    }
    try {
      mkdirSync(dirname(this.cachePath), { recursive: true });
      const temp = `${this.cachePath}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify({ version: 1, model: this.embedder.id, vectors } satisfies CacheFile), 'utf8');
      renameSync(temp, this.cachePath);
      this.cacheDirty = false;
    } catch {
      // vectors stay in RAM; the next successful sync retries the write
    }
  }
}

function keyFor(model: string, text: string): string {
  return createHash('sha1').update(model).update('\0').update(text).digest('base64url');
}
