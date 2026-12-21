import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createUiServer } from '../src/ui/server.js';
import { isGitHubApi, HttpClient } from '../src/core/http.js';
import { checkLicence } from '../src/security/scanner.js';
import { makeRoot, ecosystem, cleanup } from './helpers.js';

function rawRequest(port, { method = 'POST', path = '/api/approve', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('local UI refuses cross-site, rebinding, non-JSON, official-target and oversized writes', async () => {
  const root = makeRoot({ skills: [{ id: 'held', collection: 'quarantine' }] });
  after(() => cleanup(root));
  const ui = createUiServer(ecosystem(root), { port: 0 });
  const { port } = await ui.listen();
  try {
    const json = { 'content-type': 'application/json' };
    const body = JSON.stringify({ id: 'held', by: 'x' });

    const plain = await rawRequest(port, { headers: { 'content-type': 'text/plain' }, body });
    assert.equal(plain.status, 415);

    const crossSite = await rawRequest(port, { headers: { ...json, origin: 'https://evil.example' }, body });
    assert.equal(crossSite.status, 403);

    const rebound = await rawRequest(port, { headers: { ...json, host: `evil.example:${port}` }, body });
    assert.equal(rebound.status, 403);

    const official = await rawRequest(port, { headers: json, body: JSON.stringify({ id: 'held', by: 'x', to: 'official' }) });
    assert.equal(official.status, 400);

    const huge = await rawRequest(port, { headers: json, body: JSON.stringify({ id: 'held', by: 'x', pad: 'a'.repeat(70 * 1024) }) });
    assert.equal(huge.status, 413);

    const sameOrigin = await rawRequest(port, { method: 'GET', path: '/api/overview', headers: { origin: `http://127.0.0.1:${port}` } });
    assert.equal(sameOrigin.status, 200);
  } finally {
    await ui.close();
  }
});

test('GitHub token goes only to the api.github.com host', async () => {
  assert.equal(isGitHubApi('https://api.github.com/repos/a/b'), true);
  assert.equal(isGitHubApi('https://api.github.com.evil.dev/x'), false);
  assert.equal(isGitHubApi('https://evil.dev/?u=api.github.com'), false);
  assert.equal(isGitHubApi('http://api.github.com/repos/a/b'), false);

  const seen = [];
  const client = new HttpClient({
    cacheDir: null,
    token: 'secret',
    fetchImpl: async (url, { headers }) => {
      seen.push([url, headers.Authorization]);
      return { ok: true, status: 200, text: async () => '{}' };
    },
  });
  await client.get('https://api.github.com.evil.dev/index.json');
  await client.get('https://api.github.com/repos/a/b');
  assert.equal(seen[0][1], undefined);
  assert.equal(seen[1][1], 'Bearer secret');
});

test('licence expressions: AND needs every term, OR needs one', () => {
  assert.equal(checkLicence('MIT').compatible, true);
  assert.equal(checkLicence('MIT AND GPL-3.0-only').compatible, false);
  assert.equal(checkLicence('MIT OR GPL-3.0-only').compatible, true);
  assert.equal(checkLicence('(MIT OR GPL-3.0-only) AND Apache-2.0').compatible, true);
  assert.equal(checkLicence('(MIT OR GPL-3.0-only) AND GPL-2.0-only').compatible, false);
  assert.equal(checkLicence('Apache-2.0 WITH LLVM-exception').compatible, true);
  assert.equal(checkLicence('MIT AND').compatible, false);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hashSkillDir } from '../src/registry/metadata.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00, 0x80]);
const skillMd = (name, extra = '') => `---\nname: ${name}\ndescription: Use when testing the ${name} fixture in manager tests.\nlicense: MIT\n---\n\n# ${name}\n${extra}`;

function localSkill(name, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-src-'));
  fs.writeFileSync(path.join(dir, 'SKILL.md'), skillMd(name));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fakeGithub(files, extra = {}) {
  return {
    fetchSkillFiles: async () => ({ files, ref: 'main', treeSha: 'tree123', commit: 'c'.repeat(40), omitted: [], truncated: false, ...extra }),
    repoMeta: async () => ({ license: { spdx_id: 'MIT' } }),
    resolveCommit: async () => 'c'.repeat(40),
  };
}

test('local install copies binary files byte for byte and scans them as review', async () => {
  const root = makeRoot({});
  after(() => cleanup(root));
  const { manager } = ecosystem(root);
  const src = localSkill('pic-skill', { 'assets/logo.png': PNG });
  const r = await manager.install(src);
  assert.equal(r.scan.verdict, 'review');
  const copied = fs.readFileSync(path.join(manager.locate('pic-skill').dir, 'assets/logo.png'));
  assert.deepEqual(copied, PNG);
});

test('install --force backs up the replaced copy and never replaces an official skill', async () => {
  const root = makeRoot({ skills: [{ id: 'core-skill', collection: 'official' }] });
  after(() => cleanup(root));
  const { manager } = ecosystem(root);
  await assert.rejects(() => manager.install(localSkill('core-skill'), { force: true }), /official skill/);
  assert.ok(manager.locate('core-skill'));

  await manager.install(localSkill('mine'));
  await manager.install(localSkill('mine'), { force: true });
  const history = manager.lock().skills.mine.history;
  assert.equal(history.at(-1).action, 'force-install');
  assert.ok(fs.existsSync(path.join(history.at(-1).backup, 'SKILL.md')));
});

test('a name with no ASCII letters needs --as instead of installing into the collection root', async () => {
  const root = makeRoot({});
  after(() => cleanup(root));
  const { manager } = ecosystem(root);
  manager.github = fakeGithub({ 'SKILL.md': skillMd('代码审查') });
  await assert.rejects(() => manager.install('github:acme/skills/代码'), /Cannot derive a skill id/);
  const r = await manager.install('github:acme/skills/代码', { as: 'code-review-zh' });
  assert.equal(r.id, 'code-review-zh');
  assert.equal(fs.existsSync(path.join(root, 'skills', 'quarantine', 'SKILL.md')), false);
});

test('install refuses a partial GitHub fetch unless --allow-partial', async () => {
  const root = makeRoot({});
  after(() => cleanup(root));
  const { manager } = ecosystem(root);
  manager.github = fakeGithub({ 'SKILL.md': skillMd('big-skill') }, { omitted: [{ path: 'refs/41.md', reason: 'beyond the 40-file limit' }] });
  await assert.rejects(() => manager.install('github:acme/skills/big-skill'), /refs\/41\.md/);
  assert.equal(manager.locate('big-skill'), null);
  const r = await manager.install('github:acme/skills/big-skill', { allowPartial: true });
  assert.equal(r.id, 'big-skill');
});

test('update with no upstream SKILL.md leaves the installed copy in place', async () => {
  const root = makeRoot({});
  after(() => cleanup(root));
  const { manager } = ecosystem(root);
  manager.github = fakeGithub({ 'SKILL.md': skillMd('upd-skill') });
  await manager.install('github:acme/skills/upd-skill');
  manager.github = fakeGithub({ 'README.md': 'gone' }, { commit: 'd'.repeat(40), treeSha: 'tree456' });
  await assert.rejects(() => manager.update('upd-skill'), /no SKILL\.md/);
  assert.ok(fs.existsSync(path.join(manager.locate('upd-skill').dir, 'SKILL.md')));
});

test('after rollback the lock matches the restored files, so update works again', async () => {
  const root = makeRoot({});
  after(() => cleanup(root));
  const { manager } = ecosystem(root);
  manager.github = fakeGithub({ 'SKILL.md': skillMd('rb-skill', 'v1') }, { commit: 'a'.repeat(40), treeSha: 'tree-a' });
  await manager.install('github:acme/skills/rb-skill');
  manager.github = fakeGithub({ 'SKILL.md': skillMd('rb-skill', 'v2') }, { commit: 'b'.repeat(40), treeSha: 'tree-b' });
  await manager.update('rb-skill');
  manager.rollback('rb-skill');
  const entry = manager.lock().skills['rb-skill'];
  assert.equal(entry.contentHash, hashSkillDir(manager.locate('rb-skill').dir));
  assert.equal(entry.commit, 'a'.repeat(40));
  const again = await manager.update('rb-skill');
  assert.equal(again.updated, true);
});

test('fetchSkillFiles returns binaries as Buffers and reports what the limits left out', async () => {
  const root = makeRoot({});
  after(() => cleanup(root));
  const tree = {
    sha: 'tree1',
    truncated: false,
    tree: [
      { path: 'skills/s/SKILL.md', type: 'blob', size: 40 },
      { path: 'skills/s/img/a.png', type: 'blob', size: PNG.length },
      { path: 'skills/s/huge.md', type: 'blob', size: 10 * 1024 * 1024 },
    ],
  };
  const eco = ecosystem(root, {
    routes: {
      [`git/trees/${'e'.repeat(40)}`]: tree,
      'commits/main': { sha: 'e'.repeat(40) },
      'skills/s/SKILL.md': skillMd('s'),
      'skills/s/img/a.png': PNG,
    },
  });
  const r = await eco.discovery.github.fetchSkillFiles('acme/skills', 'main', 'skills/s');
  assert.equal(typeof r.files['SKILL.md'], 'string');
  assert.ok(Buffer.isBuffer(r.files['img/a.png']));
  assert.deepEqual(r.files['img/a.png'], PNG);
  assert.deepEqual(r.omitted.map((o) => o.path), ['huge.md']);
});

import { ftsAvailable, ftsCandidates, ftsIndexInfo, closeFtsIndex, chooseBackend, FTS_AUTO_THRESHOLD } from '../src/discovery/fts.js';

test('backend choice: explicit setting wins, FTS5 only by default at the ADR 0002 threshold', () => {
  assert.equal(chooseBackend('bm25', 50000), 'bm25');
  assert.equal(chooseBackend('fts5', 10), 'fts5');
  assert.equal(chooseBackend('auto', FTS_AUTO_THRESHOLD - 1), 'bm25');
  assert.equal(chooseBackend('auto', FTS_AUTO_THRESHOLD), 'fts5');
});

test('persistent FTS5 index is reused across processes and rebuilt when the corpus changes', async (t) => {
  if (!(await ftsAvailable())) return t.skip('node:sqlite with FTS5 is not available on this Node version');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-fts-'));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'search.db');
  const make = (extra) => [
    { id: 'godot-net', name: 'godot-net', description: 'Godot multiplayer networking' },
    { id: 'unity-nav', name: 'unity-nav', description: 'Unity navmesh pathfinding' },
    ...extra,
  ];

  const first = make([]);
  assert.deepEqual((await ftsCandidates(first, 'godot multiplayer', { cacheFile: file })).map((d) => d.id), ['godot-net']);
  assert.deepEqual(ftsIndexInfo(first), { persistent: true, rebuilt: true });
  closeFtsIndex(first);

  const same = make([]); // a new array, as a new process would load
  await ftsCandidates(same, 'unity navmesh', { cacheFile: file });
  assert.deepEqual(ftsIndexInfo(same), { persistent: true, rebuilt: false });
  closeFtsIndex(same);

  const changed = make([{ id: 'roblox-net', name: 'roblox-net', description: 'Roblox multiplayer remotes' }]);
  const hits = (await ftsCandidates(changed, 'multiplayer', { cacheFile: file })).map((d) => d.id).sort();
  assert.deepEqual(hits, ['godot-net', 'roblox-net']);
  assert.deepEqual(ftsIndexInfo(changed), { persistent: true, rebuilt: true });
  closeFtsIndex(changed);
});
