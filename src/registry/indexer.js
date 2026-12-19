import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from '../core/frontmatter.js';
import { COLLECTIONS, validateSkillMeta } from '../core/schema.js';
import { readHead, readJson } from '../core/paths.js';
import { tokensFromBytes, estimateTokens } from '../core/tokens.js';
import { inferCapabilities, inferCategory } from '../router/capabilities.js';

const toList = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',').map((s) => s.trim()) : []);

// Builds a metadata record for one skill directory without reading its body.
export function readSkillMeta(dir, { collection, root } = {}) {
  const skillFile = path.join(dir, 'SKILL.md');
  if (!fs.existsSync(skillFile)) return null;
  const { data: fm } = parseFrontmatter(readHead(skillFile));
  const sidecar = readJson(path.join(dir, 'skill.json'), {});
  const id = sidecar.id || fm.name || path.basename(dir);

  const references = {};
  for (const [name, ref] of Object.entries(sidecar.references || {})) {
    const file = path.join(dir, ref.file);
    references[name] = {
      file: ref.file,
      when: ref.when || '',
      tokens: fs.existsSync(file) ? tokensFromBytes(fs.statSync(file).size) : 0,
    };
  }

  const meta = {
    id,
    name: fm.name || sidecar.name || id,
    description: fm.description || sidecar.description || '',
    category: sidecar.category,
    tags: toList(sidecar.tags ?? fm.tags),
    capabilities: toList(sidecar.capabilities),
    platforms: toList(sidecar.platforms).length ? toList(sidecar.platforms) : ['opencode', 'claude-code', 'codex', 'cursor', 'generic'],
    dependencies: toList(sidecar.dependencies),
    conflicts: toList(sidecar.conflicts),
    activation: sidecar.activation,
    summary: sidecar.summary,
    version: sidecar.version || fm.metadata?.version || fm.version || '0.0.0',
    license: sidecar.license || fm.license || null,
    source: sidecar.source || { type: 'local' },
    collection,
    trust: collection ? COLLECTIONS[collection] : 'local-unverified',
    installed: Boolean(collection),
    generated: Boolean(sidecar.generated),
    updatedAt: sidecar.updatedAt || fs.statSync(skillFile).mtime.toISOString(),
    path: root ? path.relative(root, dir).split(path.sep).join('/') : dir,
    references,
  };
  if (!meta.capabilities.length) meta.capabilities = inferCapabilities(meta);
  if (!meta.category) meta.category = inferCategory(meta);

  meta.contextTokens = {
    level0: estimateTokens(`${meta.id} ${meta.category} ${meta.description} ${meta.capabilities.join(' ')}`),
    summary: estimateTokens(meta.summary || meta.description),
    full: tokensFromBytes(fs.statSync(skillFile).size),
    references: Object.values(references).reduce((s, r) => s + r.tokens, 0),
  };
  return meta;
}

export function scanDirectory(base, opts = {}) {
  if (!fs.existsSync(base)) return [];
  const out = [];
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const meta = readSkillMeta(path.join(base, entry.name), opts);
    if (meta) out.push(meta);
  }
  return out;
}

export function buildIndex(root) {
  const skills = [];
  const problems = [];
  for (const collection of Object.keys(COLLECTIONS)) {
    for (const meta of scanDirectory(path.join(root, 'skills', collection), { collection, root })) {
      const { errors, warnings } = validateSkillMeta(meta);
      if (errors.length || warnings.length) problems.push({ id: meta.id, errors, warnings });
      skills.push(meta);
    }
  }
  skills.sort((a, b) => a.id.localeCompare(b.id));
  return { version: 1, generatedAt: new Date().toISOString(), count: skills.length, skills, problems };
}
