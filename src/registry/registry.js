import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from '../core/frontmatter.js';
import { resolveRoot, readJson, writeJson, resolveInside } from '../core/paths.js';
import { toLevel0, toLevel1, DEFAULT_ALLOWED_TRUST } from '../core/schema.js';
import { TokenLedger, estimateTokens } from '../core/tokens.js';
import { buildIndex } from './indexer.js';
import { didYouMean } from '../core/text.js';

// Compact one-line-per-skill rendering keeps Level 0 output cheap for the model.
export function renderLevel0(records) {
  return records
    .map((r) => {
      const desc = r.description.length > 180 ? `${r.description.slice(0, 177)}...` : r.description;
      return `${r.id} [${r.category}] ${desc}${r.capabilities?.length ? ` {${r.capabilities.join(',')}}` : ''}`;
    })
    .join('\n');
}

export class Registry {
  constructor({ root, ledger } = {}) {
    this.root = resolveRoot(root);
    this.indexFile = path.join(this.root, 'registry', 'index.json');
    this.ledger = ledger || new TokenLedger();
    this.loaded = new Map();
    this.index = null;
  }

  load({ rebuild = false } = {}) {
    if (this.index && !rebuild) return this;
    const existing = rebuild ? null : readJson(this.indexFile, null);
    this.index = existing?.skills ? existing : buildIndex(this.root);
    this.byId = new Map(this.index.skills.map((s) => [s.id, s]));
    return this;
  }

  rebuild({ write = true } = {}) {
    const previous = readJson(this.indexFile, null);
    this.index = buildIndex(this.root, { previous });
    this.byId = new Map(this.index.skills.map((s) => [s.id, s]));
    if (write) {
      const { problems, reused, ...persisted } = this.index;
      writeJson(this.indexFile, persisted);
    }
    return this.index;
  }

  all() {
    return this.load().index.skills;
  }

  get(id) {
    return this.load().byId.get(id);
  }

  list({ category, tags, capability, trust = DEFAULT_ALLOWED_TRUST, includeExperimental = false } = {}) {
    const allowed = new Set(trust);
    if (includeExperimental) allowed.add('experimental');
    return this.all()
      .filter((s) => allowed.has(s.trust))
      .filter((s) => !category || s.category === category)
      .filter((s) => !capability || s.capabilities.includes(capability))
      .filter((s) => !tags?.length || tags.every((t) => s.tags.includes(t)));
  }

  level0(records = this.list(), { record = true } = {}) {
    const view = records.map(toLevel0);
    if (record) this.ledger.record('L0', `level0:${view.length}`, estimateTokens(renderLevel0(view)));
    return view;
  }

  unknown(id) {
    return new Error(`Unknown skill "${id}".${didYouMean(id, this.all().map((s) => s.id))}`);
  }

  summary(id) {
    const meta = this.get(id);
    if (!meta) throw this.unknown(id);
    const view = toLevel1(meta);
    this.ledger.record('L1', id, estimateTokens(view));
    return view;
  }

  // Level 2. A skill already loaded in this session is not re-sent; callers get
  // a pointer instead so the same instructions never enter the context twice.
  loadFull(id, { references = [] } = {}) {
    const meta = this.get(id);
    if (!meta) throw this.unknown(id);
    if (this.loaded.has(id)) {
      return { id, alreadyLoaded: true, references: references.map((r) => this.loadReference(id, r)) };
    }
    const raw = fs.readFileSync(path.join(this.root, meta.path, 'SKILL.md'), 'utf8');
    const { body } = parseFrontmatter(raw);
    const content = body.trim();
    this.loaded.set(id, new Set());
    this.ledger.record('L2', id, estimateTokens(content));
    return {
      id,
      name: meta.name,
      version: meta.version,
      content,
      availableReferences: Object.fromEntries(Object.entries(meta.references).map(([n, r]) => [n, r.when])),
      references: references.map((r) => this.loadReference(id, r)),
    };
  }

  loadReference(id, name) {
    const meta = this.get(id);
    const ref = meta?.references?.[name];
    if (!ref) return { name, error: `Skill "${id}" has no reference "${name}"` };
    const seen = this.loaded.get(id) || new Set();
    if (seen.has(name)) return { name, alreadyLoaded: true };
    const file = resolveInside(path.join(this.root, meta.path), ref.file);
    if (!file) return { name, error: `Reference "${name}" of skill "${id}" is outside the skill directory` };
    const content = fs.readFileSync(file, 'utf8');
    seen.add(name);
    this.loaded.set(id, seen);
    this.ledger.record('L2-ref', `${id}/${name}`, estimateTokens(content));
    return { name, content };
  }

  resetSession() {
    this.loaded.clear();
    this.ledger.reset();
  }
}
