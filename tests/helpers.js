import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEcosystem } from '../src/index.js';
import { HttpClient } from '../src/core/http.js';

export function writeSkill(root, collection, id, { description, body = '', meta = {}, files = {} } = {}) {
  const dir = path.join(root, 'skills', collection, id);
  fs.mkdirSync(dir, { recursive: true });
  const desc = description || `Use when testing the ${id} fixture skill in automated tests of the Infaix router.`;
  fs.writeFileSync(
    path.join(dir, 'SKILL.md'),
    `---\nname: ${id}\ndescription: ${desc}\n---\n\n# ${id}\n\n## When to use\n\n- fixture\n\n## Procedure\n\n1. Do the thing.\n2. Verify the thing.\n${body}\n`,
  );
  fs.writeFileSync(path.join(dir, 'skill.json'), JSON.stringify({ id, version: '1.0.0', license: 'MIT', platforms: ['opencode', 'generic'], ...meta }, null, 2));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  return dir;
}

export function makeRoot({ skills = [], catalog = [], localPaths = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-test-'));
  fs.mkdirSync(path.join(root, 'registry'), { recursive: true });
  fs.writeFileSync(path.join(root, 'registry', 'sources.json'), JSON.stringify({ localPaths, approved: [], external: { skillsSh: { enabled: true }, githubSearch: { enabled: true } } }));
  fs.writeFileSync(path.join(root, 'registry', 'external-catalog.json'), JSON.stringify({ skills: catalog }));
  for (const s of skills) writeSkill(root, s.collection || 'official', s.id, s);
  return root;
}

// Fake fetch: maps URL substrings to bodies and records every call.
export function fakeFetch(routes = {}) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) return { ok: false, status: 404, text: async () => 'not found' };
    const value = routes[key];
    const body = typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value);
    const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
    return { ok: true, status: 200, text: async () => bytes.toString('utf8'), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) };
  };
  impl.calls = calls;
  return impl;
}

export function ecosystem(root, { routes, offline = false, semantic } = {}) {
  const fetchImpl = fakeFetch(routes || {});
  const http = new HttpClient({ cacheDir: null, offline, fetchImpl, token: null });
  const eco = createEcosystem({ root, projectDir: root, offline, semantic, http });
  eco.registry.rebuild();
  return { ...eco, fetchImpl };
}

export const cleanup = (root) => fs.rmSync(root, { recursive: true, force: true });
