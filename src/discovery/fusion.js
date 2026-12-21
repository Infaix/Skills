// Reciprocal Rank Fusion. Rank-based, so lexical and semantic scores do not
// need to share a scale. k=60 is the value used by the original RRF paper and
// by the local hybrid-search tools reviewed for this router.
export function reciprocalRankFusion(rankings, { k = 60, limit = 20 } = {}) {
  const scores = new Map();
  const sources = new Map();
  for (const ranking of rankings) {
    ranking.forEach((item, index) => {
      const id = item.id || item.doc?.id;
      if (!id) return;
      scores.set(id, (scores.get(id) || 0) + 1 / (k + index + 1));
      if (!sources.has(id)) sources.set(id, []);
      sources.get(id).push(item.source || 'unknown');
    });
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id, score]) => ({ id, score: Number(score.toFixed(6)), sources: sources.get(id) }));
}
