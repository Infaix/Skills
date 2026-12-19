import { tokenize } from '../core/text.js';

const FIELD_WEIGHTS = { name: 3, id: 3, tags: 2.5, capabilities: 2.5, category: 1.5, description: 1 };
const K1 = 1.2;
const B = 0.75;

const fieldText = (doc, field) => {
  const v = doc[field];
  return Array.isArray(v) ? v.join(' ') : v || '';
};

// Field-weighted BM25 over Level 0 metadata. Indexes are cached per corpus
// array so repeated searches in a session cost nothing to rebuild.
const indexCache = new WeakMap();

function buildIndex(docs) {
  const postings = new Map();
  const lengths = [];
  for (let i = 0; i < docs.length; i++) {
    const tf = new Map();
    let len = 0;
    for (const [field, weight] of Object.entries(FIELD_WEIGHTS)) {
      for (const term of tokenize(fieldText(docs[i], field))) {
        tf.set(term, (tf.get(term) || 0) + weight);
        len += weight;
      }
    }
    lengths.push(len);
    for (const [term, f] of tf) {
      if (!postings.has(term)) postings.set(term, []);
      postings.get(term).push([i, f]);
    }
  }
  const avgLen = lengths.reduce((a, b) => a + b, 0) / (lengths.length || 1);
  return { postings, lengths, avgLen, n: docs.length };
}

export function bm25Search(docs, query, { limit = 10, filter } = {}) {
  if (!docs.length) return [];
  let index = indexCache.get(docs);
  if (!index) {
    index = buildIndex(docs);
    indexCache.set(docs, index);
  }
  const terms = [...new Set(tokenize(query))];
  const scores = new Map();
  const matched = new Map();
  for (const term of terms) {
    const list = index.postings.get(term);
    if (!list) continue;
    const idf = Math.log(1 + (index.n - list.length + 0.5) / (list.length + 0.5));
    for (const [i, f] of list) {
      const norm = f + K1 * (1 - B + (B * index.lengths[i]) / index.avgLen);
      scores.set(i, (scores.get(i) || 0) + idf * ((f * (K1 + 1)) / norm));
      if (!matched.has(i)) matched.set(i, []);
      matched.get(i).push(term);
    }
  }
  const maxPossible = terms.length ? terms.length * Math.log(1 + index.n) * (K1 + 1) : 1;
  return [...scores.entries()]
    .map(([i, score]) => ({
      doc: docs[i],
      score,
      // Fraction of query terms matched: a scale-free signal for tier cut-offs.
      coverage: matched.get(i).length / (terms.length || 1),
      normalized: Math.min(1, score / maxPossible),
      matched: matched.get(i),
    }))
    .filter((r) => !filter || filter(r.doc))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
