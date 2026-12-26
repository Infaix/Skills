import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { tokenize } from '../core/text.js';

const toList = (v) => (Array.isArray(v) ? v.filter(Boolean) : typeof v === 'string' && v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);

const NEGATIVE = /(?:^|[.\n;]\s*|\*\*)(?:not for|do not use(?: this skill)?(?: when| for)?|don't use(?: this skill)?(?: when| for)?)\s+([^*\n.]{4,90})/gi;

export function fingerprintFiles(dir) {
  const hash = crypto.createHash('sha256');
  for (const name of ['SKILL.md', 'skill.json']) {
    const file = path.join(dir, name);
    hash.update(name);
    hash.update('\0');
    if (fs.existsSync(file)) hash.update(fs.readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export function hashSkillDir(dir) {
  const hash = crypto.createHash('sha256');
  const walk = (current, prefix) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      // node_modules counts: the hash must cover everything the scanner reads.
      if (entry.name === '.git') continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink() || fs.lstatSync(full).isSymbolicLink()) {
        throw new Error(`Skill directory contains symlink(s): ${rel}`);
      }
      if (entry.isDirectory()) walk(full, rel);
      else {
        hash.update(rel);
        hash.update('\0');
        hash.update(fs.readFileSync(full));
        hash.update('\0');
      }
    }
  };
  walk(dir, '');
  return hash.digest('hex');
}

export function hashSkillFiles(files) {
  const hash = crypto.createHash('sha256');
  for (const rel of Object.keys(files).sort()) {
    hash.update(rel.split(path.sep).join('/'));
    hash.update('\0');
    hash.update(String(files[rel]));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export function extractNegativeTriggers(text) {
  const found = [];
  const src = String(text || '');
  for (const match of src.matchAll(NEGATIVE)) {
    const phrase = match[1].replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim();
    if (phrase.split(' ').length >= 2) found.push(phrase);
  }
  return [...new Set(found)].slice(0, 8);
}

export function routingFields({ id, name, description, tags = [], capabilities = [], sidecar = {}, bodyHead = '' }) {
  const aliases = [...new Set([...toList(sidecar.aliases), id.replace(/-/g, ' '), name].filter(Boolean))];
  const keywords = [...new Set([
    ...toList(sidecar.keywords),
    ...tags,
    ...capabilities,
    ...tokenize(`${name} ${description}`).slice(0, 24),
  ])];
  const sidecarUseWhen = toList(sidecar.useWhen || sidecar.use_when || sidecar.triggers);
  const useWhen = [...new Set([
    ...sidecarUseWhen,
    ...(!sidecarUseWhen.length && /\buse when\b/i.test(description) ? [description] : []),
  ])].slice(0, 24);
  const notWhen = [...new Set([
    ...toList(sidecar.notWhen || sidecar.not_when || sidecar.negativeTriggers),
    ...extractNegativeTriggers(`${description}\n${bodyHead}`),
  ])].slice(0, 8);
  return { aliases, keywords, useWhen, notWhen };
}

export function metadataQuality(meta) {
  const checks = [
    Boolean(meta.name && meta.description),
    String(meta.description || '').length >= 60,
    Boolean(meta.summary),
    (meta.capabilities || []).length > 0,
    (meta.tags || []).length > 0,
    Boolean(meta.version && meta.version !== '0.0.0'),
  ];
  return Number((checks.filter(Boolean).length / checks.length).toFixed(2));
}
