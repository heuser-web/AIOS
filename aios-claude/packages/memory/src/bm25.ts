interface DocStats {
  length: number;
  tf: Map<string, number>;
}

export interface ScoredId {
  id: string;
  score: number;
}

/** Okapi BM25 keyword index. */
export class Bm25Index {
  private readonly docs = new Map<string, DocStats>();
  private readonly df = new Map<string, number>();
  private totalLength = 0;

  constructor(private readonly k1 = 1.2, private readonly b = 0.75) {}

  get size(): number {
    return this.docs.size;
  }

  add(id: string, tokens: readonly string[]): void {
    if (this.docs.has(id)) this.remove(id);
    const tf = new Map<string, number>();
    for (const token of tokens) tf.set(token, (tf.get(token) ?? 0) + 1);
    for (const term of tf.keys()) this.df.set(term, (this.df.get(term) ?? 0) + 1);
    this.docs.set(id, { length: tokens.length, tf });
    this.totalLength += tokens.length;
  }

  remove(id: string): void {
    const doc = this.docs.get(id);
    if (!doc) return;
    for (const term of doc.tf.keys()) {
      const next = (this.df.get(term) ?? 1) - 1;
      if (next <= 0) this.df.delete(term);
      else this.df.set(term, next);
    }
    this.totalLength -= doc.length;
    this.docs.delete(id);
  }

  search(queryTokens: readonly string[], limit: number, accept?: (id: string) => boolean): ScoredId[] {
    const n = this.docs.size;
    if (n === 0 || queryTokens.length === 0) return [];
    const avgLength = this.totalLength / n || 1;
    const terms = [...new Set(queryTokens)];
    const results: ScoredId[] = [];
    for (const [id, doc] of this.docs) {
      if (accept && !accept(id)) continue;
      let score = 0;
      for (const term of terms) {
        const freq = doc.tf.get(term);
        if (!freq) continue;
        const df = this.df.get(term) ?? 0;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        score += idf * ((freq * (this.k1 + 1)) / (freq + this.k1 * (1 - this.b + (this.b * doc.length) / avgLength)));
      }
      if (score > 0) results.push({ id, score });
    }
    results.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
    return results.slice(0, limit);
  }
}
