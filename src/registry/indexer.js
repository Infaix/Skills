import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from '../core/frontmatter.js';
import { COLLECTIONS, validateSkillMeta } from '../core/schema.js';
import { readHead, readJson, resolveInside } from '../core/paths.js';
import { tokensFromBytes, estimateTokens } from '../core/tokens.js';
import { inferCapabilities, inferCategory } from '../router/capabilities.js';
import { fingerprintFiles, metadataQuality, routingFields } from './metadata.js';
import { readInfaixMetadata } from './infaix-meta.js';
import { findSymlinks } from '../security/symlinks.js';

const toList = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',').map((s) => s.trim()) : []);

// Builds a metadata record for one skill directory. The body is hashed for
// change detection and scanned only in the first 8 KB for negative triggers;
// instruction text is never stored in the index.
export function readSkillMeta(dir, { collection, root } = {}) {
  const skillFile = path.join(dir, 'SKILL.md');
  if (!fs.existsSync(skillFile)) return null;
  const links = findSymlinks(dir);
  if (links.length) {
    const err = new Error(`Skill directory contains symlink(s): ${links.join(', ')}`);
    err.code = 'SYMLINK';
    throw err;
  }
  const head = readHead(skillFile);
  const { data: fm, body } = parseFrontmatter(head);
  const sidecar = { ...readInfaixMetadata(fm), ...readJson(path.join(dir, 'skill.json'), {}) };
  const id = String(sidecar.id || fm.name || path.basename(dir));

  const references = {};
  for (const [name, ref] of Object.entries(sidecar.references || {})) {
    if (typeof ref?.file !== 'string') continue;
    const file = resolveInside(dir, ref.file);
    references[name] = {
      file: ref.file,
      when: ref.when || '',
      tokens: file && fs.existsSync(file) ? tokensFromBytes(fs.statSync(file).size) : 0,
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
    license: sidecar.license || fm.license || (collection === 'official' ? 'MIT' : null),
    source: sidecar.source || { type: 'local' },
    collection,
    trust: collection ? COLLECTIONS[collection] : 'local-unverified',
    installed: Boolean(collection),
    generated: Boolean(sidecar.generated),
    licenceAccepted: Boolean(sidecar.licenceAcceptance),
    updatedAt: sidecar.updatedAt || fs.statSync(skillFile).mtime.toISOString(),
    path: root ? path.relative(root, dir).split(path.sep).join('/') : dir,
    references,
  };
  if (!meta.capabilities.length) meta.capabilities = inferCapabilities(meta);
  if (!meta.category) meta.category = inferCategory(meta);
  Object.assign(meta, routingFields({
    id: meta.id,
    name: meta.name,
    description: meta.description,
    tags: meta.tags,
    capabilities: meta.capabilities,
    sidecar,
    bodyHead: body,
  }));
  meta.subcategory = sidecar.subcategory || meta.capabilities[0] || meta.category;
  meta.projectCompatibility = toList(sidecar.projectCompatibility || sidecar.activation?.projectHas);
  meta.environments = toList(sidecar.environments).length ? toList(sidecar.environments) : meta.platforms;
  meta.fingerprint = fingerprintFiles(dir);
  meta.qualityScore = metadataQuality(meta);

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
    if (entry.name.startsWith('.')) continue;
    const dir = path.join(base, entry.name);
    if (entry.isSymbolicLink() || fs.lstatSync(dir).isSymbolicLink()) {
      out.push({ id: entry.name, symlinkError: `Skill directory contains symlink(s): .` });
      continue;
    }
    if (!entry.isDirectory()) continue;
    try {
      const meta = readSkillMeta(dir, opts);
      if (meta) out.push(meta);
    } catch (err) {
      if (err.code === 'SYMLINK') out.push({ id: entry.name, symlinkError: err.message });
      else throw err;
    }
  }
  return out;
}

export function buildIndex(root, { previous } = {}) {
  const skills = [];
  const problems = [];
  const prevByPath = new Map((previous?.skills || []).map((s) => [s.path, s]));
  let reused = 0;
  for (const collection of Object.keys(COLLECTIONS)) {
    for (const meta of scanDirectory(path.join(root, 'skills', collection), { collection, root })) {
      if (meta?.symlinkError) {
        problems.push({ id: meta.id, errors: [meta.symlinkError], warnings: [] });
        continue;
      }
      const prior = prevByPath.get(meta.path);
      // Unchanged files keep their timestamp, but the record is always the freshly derived one,
      // so a change to the indexing rules reaches every skill.
      const unchanged = Boolean(prior?.fingerprint && prior.fingerprint === meta.fingerprint);
      const record = unchanged ? { ...meta, updatedAt: prior.updatedAt } : meta;
      if (unchanged) reused++;
      const { errors, warnings } = validateSkillMeta(record);
      if (record.collection && record.collection !== 'official' && record.collection !== 'quarantine') {
        const dir = path.join(root, record.path);
        const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
        if (!names.some((n) => /^(LICENSE|LICENCE)(\.|$)/i.test(n))) warnings.push('LICENSE file missing');
      }
      if (errors.length || warnings.length) problems.push({ id: record.id, errors, warnings });
      skills.push(record);
    }
  }
  skills.sort((a, b) => a.id.localeCompare(b.id));
  return { version: 1, generatedAt: new Date().toISOString(), count: skills.length, skills, problems, reused };
}
