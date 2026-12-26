import { tokenize } from '../core/text.js';
import { readJson, REPO_ROOT } from '../core/paths.js';
import path from 'node:path';

const FIELD_WEIGHTS = {
  name: 3,
  id: 3,
  aliases: 3,
  tags: 2.5,
  capabilities: 2.5,
  keywords: 2,
  useWhen: 2,
  category: 1.5,
  subcategory: 1.5,
  description: 1,
};

let synonymsCache;
export function loadSynonyms(file = path.join(REPO_ROOT, 'registry', 'synonyms.json')) {
  if (!synonymsCache || synonymsCache.file !== file) synonymsCache = { file, map: readJson(file, {}) };
  return synonymsCache.map;
}

// Query terms arrive stemmed ("kubernetes" -> "kubernete", "ts" -> "t"), so the
// lookup is keyed the same way. A Map also keeps words like "constructor" from
// reaching Object.prototype.
const synonymLookups = new WeakMap();
function synonymLookup(map) {
  let lookup = synonymLookups.get(map);
  if (!lookup) {
    lookup = new Map();
    for (const [key, alts] of Object.entries(map)) {
      const stems = tokenize(key);
      if (stems.length === 1 && Array.isArray(alts)) lookup.set(stems[0], [...(lookup.get(stems[0]) || []), ...alts]);
    }
    synonymLookups.set(map, lookup);
  }
  return lookup;
}

export function expandSynonyms(terms, map = loadSynonyms()) {
  const lookup = synonymLookup(map);
  const extra = [];
  for (const term of terms) {
    for (const alt of lookup.get(term) || []) extra.push(...tokenize(alt));
  }
  return [...new Set(extra.filter((t) => !terms.includes(t)))];
}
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
    let len = 0;
    for (const [field, weight] of Object.entries(FIELD_WEIGHTS)) {
      for (const term of tokenize(fieldText(docs[i], field))) {
        let list = postings.get(term);
        if (!list) postings.set(term, (list = []));
        const last = list[list.length - 1];
        if (last?.[0] === i) last[1] += weight;
        else list.push([i, weight]);
        len += weight;
      }
    }
    lengths.push(len);
  }
  const avgLen = lengths.reduce((a, b) => a + b, 0) / (lengths.length || 1);
  return { postings, lengths, avgLen, n: docs.length };
}

export function bm25Search(docs, query, { limit = 10, filter, synonyms = true } = {}) {
  if (!docs.length) return [];
  let index = indexCache.get(docs);
  if (!index) {
    index = buildIndex(docs);
    indexCache.set(docs, index);
  }
  const terms = [...new Set(tokenize(query))];
  // Synonyms widen recall. Coverage still counts only the original query terms
  // so tier cut-offs and existing discovery ranking stay comparable.
  const scoreTerms = synonyms ? [...terms, ...expandSynonyms(terms)] : terms;
  const scores = new Map();
  const matched = new Map();
  for (const term of scoreTerms) {
    const list = index.postings.get(term);
    if (!list) continue;
    const idf = Math.log(1 + (index.n - list.length + 0.5) / (list.length + 0.5));
    const original = terms.includes(term);
    for (const [i, f] of list) {
      const norm = f + K1 * (1 - B + (B * index.lengths[i]) / index.avgLen);
      scores.set(i, (scores.get(i) || 0) + idf * ((f * (K1 + 1)) / norm) * (original ? 1 : 0.6));
      if (original) {
        if (!matched.has(i)) matched.set(i, []);
        matched.get(i).push(term);
      }
    }
  }
  const maxPossible = terms.length ? terms.length * Math.log(1 + index.n) * (K1 + 1) : 1;
  return [...scores.entries()]
    .map(([i, score]) => ({
      doc: docs[i],
      score,
      // Fraction of query terms matched: a scale-free signal for tier cut-offs.
      coverage: (matched.get(i)?.length || 0) / (terms.length || 1),
      normalized: Math.min(1, score / maxPossible),
      matched: matched.get(i) || [],
    }))
    .filter((r) => !filter || filter(r.doc))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
