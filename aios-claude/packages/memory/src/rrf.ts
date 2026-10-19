export interface FusedId {
  id: string;
  score: number;
  /** 1-based rank in each input list, or null when absent from it. */
  ranks: Array<number | null>;
}

/**
 * Reciprocal Rank Fusion (Cormack et al., 2009): score = Σ 1 / (k + rank).
 * Rank-based, so BM25 and cosine scores never need to share a scale.
 */
export function reciprocalRankFusion(rankings: ReadonlyArray<ReadonlyArray<string>>, k = 60): FusedId[] {
  const fused = new Map<string, FusedId>();
  rankings.forEach((ranking, listIndex) => {
    ranking.forEach((id, position) => {
      let entry = fused.get(id);
      if (!entry) {
        entry = { id, score: 0, ranks: rankings.map(() => null) };
        fused.set(id, entry);
      }
      const rank = position + 1;
      entry.ranks[listIndex] = rank;
      entry.score += 1 / (k + rank);
    });
  });
  return [...fused.values()].sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
}
