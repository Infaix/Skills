import path from 'node:path';
import { REPO_ROOT, readJson } from '../core/paths.js';
import { normalize, containsPhrase, tokenize } from '../core/text.js';

const STRONG = 2;
const WEAK = 1;
const ACTIVATION = 2;

let cached;

export function loadTaxonomy(file = path.join(REPO_ROOT, 'registry', 'capabilities.json')) {
  if (cached && cached.file === file) return cached.data;
  const data = readJson(file, { capabilities: [], phases: [], trivial: [] });
  data.byId = Object.fromEntries(data.capabilities.map((c) => [c.id, c]));
  data.trivialRes = (data.trivial || []).map((p) => new RegExp(p, 'i'));
  cached = { file, data };
  return data;
}

export function isTrivialTask(text, taxonomy = loadTaxonomy()) {
  const t = String(text).trim();
  return taxonomy.trivialRes.some((re) => re.test(t));
}

// Returns capabilities whose keyword evidence crosses the activation threshold.
// A strong keyword activates on its own; weak keywords need corroboration.
export function extractCapabilities(text, taxonomy = loadTaxonomy(), { threshold = ACTIVATION } = {}) {
  const norm = normalize(text);
  const matches = [];
  for (const cap of taxonomy.capabilities) {
    for (const [list, weight] of [
      [cap.strong, STRONG],
      [cap.weak, WEAK],
    ]) {
      for (const kw of list || []) {
        if (containsPhrase(norm, kw)) matches.push({ cap, kw, key: tokenize(kw, { keepStopwords: true }).join(' '), weight });
      }
    }
    // Patterns cover phrasings where words sit between the telling ones ("takes 8 seconds to load").
    for (const source of cap.patterns || []) {
      const hit = norm.match(new RegExp(source));
      if (hit) matches.push({ cap, kw: hit[0].trim(), key: tokenize(hit[0], { keepStopwords: true }).join(' '), weight: STRONG });
    }
  }

  // Longest match wins across capabilities: "sql" inside a matched
  // "sql injection" is evidence for security, not databases.
  const shadowed = (m) =>
    matches.some((o) => o.cap !== m.cap && o.key.length > m.key.length && ` ${o.key} `.includes(` ${m.key} `));

  const byCap = new Map();
  for (const m of matches) {
    if (shadowed(m)) continue;
    const entry = byCap.get(m.cap) || { score: 0, evidence: [], keys: new Set() };
    // "test" and "tests" stem to the same key and count once.
    if (entry.keys.has(m.key)) continue;
    entry.keys.add(m.key);
    entry.score += m.weight;
    entry.evidence.push(m.kw);
    byCap.set(m.cap, entry);
  }

  const found = [];
  for (const [cap, { score, evidence }] of byCap) {
    if (score >= threshold) found.push({ id: cap.id, category: cap.category, phase: cap.phase, score, evidence });
  }
  return found.sort((a, b) => b.score - a.score);
}

// Used for external skills that declare no capabilities: infer them from text.
export function inferCapabilities(meta, taxonomy = loadTaxonomy()) {
  const text = [meta.name, meta.description, ...(meta.tags || [])].join(' ');
  return extractCapabilities(text, taxonomy).map((c) => c.id);
}

export function inferCategory(meta, taxonomy = loadTaxonomy()) {
  const caps = meta.capabilities?.length ? meta.capabilities : inferCapabilities(meta, taxonomy);
  const counts = {};
  for (const id of caps) {
    const cat = taxonomy.byId[id]?.category;
    if (cat) counts[cat] = (counts[cat] || 0) + 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'development';
}

export function phaseIndex(capId, taxonomy = loadTaxonomy()) {
  const phase = taxonomy.byId[capId]?.phase;
  const idx = taxonomy.phases.indexOf(phase);
  return idx < 0 ? taxonomy.phases.length : idx;
}
