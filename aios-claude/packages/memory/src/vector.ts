import type { Embedder } from './types';
import { tokenize } from './tokenize';
import type { ScoredId } from './bm25';

function fnv1a(text: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Local, dependency-free embedding: signed feature hashing over word unigrams,
 * word bigrams and character trigrams, L2-normalised. It catches paraphrase and
 * partial-word overlap that BM25 misses (e.g. "deploy" ↔ "deployment") without
 * shipping a model. Swap in a neural embedder through the Embedder interface.
 */
export class HashedNgramEmbedder implements Embedder {
  readonly id: string;

  constructor(readonly dims = 512) {
    this.id = `hashed-ngram-${dims}`;
  }

  embed(text: string): Float32Array {
    const vector = new Float32Array(this.dims);
    const tokens = tokenize(text);
    const add = (feature: string, weight: number) => {
      const h = fnv1a(feature);
      const index = h % this.dims;
      const sign = (fnv1a(feature, 0x9747b28c) & 1) === 0 ? 1 : -1;
      vector[index] = (vector[index] ?? 0) + sign * weight;
    };
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i] as string;
      add(`w:${token}`, 1);
      const next = tokens[i + 1];
      if (next) add(`b:${token} ${next}`, 0.7);
      const padded = `#${token}#`;
      for (let j = 0; j + 3 <= padded.length; j += 1) add(`c:${padded.slice(j, j + 3)}`, 0.35);
    }
    // Sublinear damping, then unit length so dot product equals cosine similarity.
    let norm = 0;
    for (let i = 0; i < vector.length; i += 1) {
      const v = vector[i] as number;
      const damped = Math.sign(v) * Math.log1p(Math.abs(v));
      vector[i] = damped;
      norm += damped * damped;
    }
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < vector.length; i += 1) vector[i] = (vector[i] as number) / norm;
    return vector;
  }
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) dot += (a[i] as number) * (b[i] as number);
  return dot;
}

/** Brute-force cosine index; exact and fast at the few-thousand-record scale AIOS uses. */
export class VectorIndex {
  private readonly vectors = new Map<string, Float32Array>();

  constructor(readonly embedder: Embedder) {}

  get size(): number {
    return this.vectors.size;
  }

  add(id: string, text: string): void {
    this.vectors.set(id, this.embedder.embed(text));
  }

  remove(id: string): void {
    this.vectors.delete(id);
  }

  search(query: string, limit: number, accept?: (id: string) => boolean, minSimilarity = 0.05): ScoredId[] {
    const q = this.embedder.embed(query);
    const results: ScoredId[] = [];
    for (const [id, vector] of this.vectors) {
      if (accept && !accept(id)) continue;
      const score = cosine(q, vector);
      if (score >= minSimilarity) results.push({ id, score });
    }
    results.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
    return results.slice(0, limit);
  }
}
