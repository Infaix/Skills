import path from 'node:path';
import { readJson } from '../core/paths.js';
import { tokenize } from '../core/text.js';
import { loadTaxonomy } from '../router/capabilities.js';

const SYNONYMS = {
  csharp: ['c#', 'csharp', '.net', 'dotnet'],
  godot: ['godot', 'gdscript'],
  roblox: ['roblox', 'luau', 'rojo'],
  multiplayer: ['multiplayer', 'networking', 'rpc'],
  blender: ['blender', 'rigging', 'rig'],
  llm: ['llm', 'local model', 'ollama', 'vllm', 'quantization', 'quantisation'],
  api: ['api', 'rest', 'authentication'],
};

// Whole words only (an optional plural): "rig" must not match "trigger".
const mentions = (text, word) => new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?(?![a-z0-9])`).test(text);

export function expandQuery(query) {
  const q = String(query || '').toLowerCase();
  const extra = [];
  for (const [key, words] of Object.entries(SYNONYMS)) {
    if (words.some((w) => mentions(q, w)) || mentions(q, key)) extra.push(...words);
  }
  return [...new Set([q, ...extra])].join(' ');
}

function corpus(root, registry, catalog) {
  const inventory = readJson(path.join(root, 'registry', 'inventory.json'), { skills: [] });
  const installed = registry.all().map((s) => ({ ...s, origin: 'installed' }));
  const catalogued = catalog.map((s) => ({ ...s, origin: 'catalog' }));
  const inventoried = (inventory.skills || []).map((s) => ({ ...s, origin: s.importStatus || 'inventory' }));
  const seen = new Set();
  const docs = [];
  for (const doc of [...installed, ...catalogued, ...inventoried]) {
    const key = doc.id;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    docs.push(doc);
  }
  return { docs, inventory };
}

function matches(doc, terms) {
  const text = tokenize([doc.id, doc.name, doc.description, doc.category, ...(doc.tags || []), ...(doc.capabilities || [])].join(' '));
  const set = new Set(text);
  let hits = 0;
  for (const term of terms) {
    if (set.has(term)) hits += 2;
    else if (term.length >= 5 && [...set].some((token) => token.length >= 5 && (token.startsWith(term) || term.startsWith(token)))) hits += 1;
  }
  // Compare with the start of each id word: "test" must not match "latest".
  const id = tokenize(`${doc.id} ${doc.name || ''}`);
  if (terms.some((term) => term.length >= 4 && id.some((word) => word.startsWith(term)))) hits += 3;
  return hits;
}

export function coverageReport({ root, registry, catalog }) {
  const { docs, inventory } = corpus(root, registry, catalog);
  const taxonomy = loadTaxonomy();
  const capabilities = taxonomy.capabilities.map((cap) => {
    const covering = docs.filter((d) => (d.capabilities || []).includes(cap.id) || matches(d, tokenize(cap.strong.join(' '))) > 0);
    return {
      id: cap.id,
      category: cap.category,
      skills: covering.slice(0, 12).map((d) => d.id),
      count: covering.length,
      installed: covering.filter((d) => d.origin === 'installed').length,
      gap: covering.length === 0,
    };
  });
  const overlaps = capabilities.filter((c) => c.count > 3).map((c) => ({ capability: c.id, count: c.count, examples: c.skills.slice(0, 5) }));
  return {
    generatedAt: new Date().toISOString(),
    skillsConsidered: docs.length,
    capabilities,
    gaps: capabilities.filter((c) => c.gap).map((c) => c.id),
    overlaps,
    inventoryCounts: inventory.counts || null,
  };
}

export function answerCoverage(question, { root, registry, catalog }) {
  const { docs } = corpus(root, registry, catalog);
  const expanded = expandQuery(question);
  const terms = tokenize(expanded);
  const required = ['roblox', 'godot', 'blender', 'playwright', 'unity', 'unreal'].filter((term) => question.toLowerCase().includes(term));
  const ranked = docs
    .map((doc) => ({ doc, hits: matches(doc, terms) }))
    .filter((x) => x.hits > 0)
    .filter((x) => !required.length || required.every((term) => `${x.doc.id} ${x.doc.name || ''}`.toLowerCase().includes(term)))
    .sort((a, b) => b.hits - a.hits || String(a.doc.id).localeCompare(String(b.doc.id)));
  const strong = ranked.filter((x) => x.hits >= 4);
  const chosen = (strong.length ? strong : ranked).slice(0, 8);
  return {
    question,
    found: chosen.length > 0,
    strength: chosen.length >= 3 ? 'covered' : chosen.length ? 'partial' : 'missing',
    skills: chosen.map((x) => ({
      id: x.doc.id,
      origin: x.doc.origin,
      description: (x.doc.description || '').slice(0, 180),
      license: x.doc.license || null,
      importStatus: x.doc.importStatus || x.doc.origin,
    })),
    next: chosen.length ? 'Evaluate the listed skills before installing. Catalogue entries stay untrusted until approved.' : 'No local or catalogued skill matched. Search external sources before generating a new skill.',
  };
}
