import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeRoot, ecosystem, cleanup, writeSkill } from './helpers.js';
import { findSymlinks } from '../src/security/symlinks.js';
import { readSecurityEvents } from '../src/security/events.js';

const root = makeRoot({
  skills: [{ id: 'pytest-helper', description: 'Use when writing pytest unit tests and fixtures for Python code.', meta: { category: 'testing', capabilities: ['unit-testing'] } }],
});
after(() => cleanup(root));

function trySymlink(target, dest) {
  for (const type of ['file', 'junction']) {
    try {
      fs.symlinkSync(target, dest, type);
      return true;
    } catch {
      // Windows often needs elevation for file symlinks; junctions may still work.
    }
  }
  return false;
}

test('symlinked skill files are refused on index and install', async (t) => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-link-'));
  after(() => cleanup(src));
  const dir = writeSkill(src, 'x', 'linked-skill', { description: 'Use when testing symlink refusal in the Infaix installer.', meta: { license: 'MIT' } });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-link-target-'));
  after(() => cleanup(outside));
  const link = path.join(dir, 'linked-ref');
  if (!trySymlink(outside, link)) {
    t.skip('symlinks are not permitted in this environment');
    return;
  }
  assert.ok(findSymlinks(dir).includes('linked-ref'));
  const { manager, registry } = ecosystem(root);
  await assert.rejects(manager.install(dir), /symlink/);
  assert.ok(readSecurityEvents(root).some((e) => e.type === 'symlink-refused'));

  const installed = writeSkill(root, 'official', 'linked-copy', { description: 'Use when testing symlink refusal during registry indexing.', meta: { license: 'MIT' } });
  if (!trySymlink(outside, path.join(installed, 'linked-ref'))) {
    t.skip('symlinks are not permitted in this environment');
    return;
  }
  const index = registry.rebuild();
  assert.equal(registry.get('linked-copy'), undefined);
  assert.ok(index.problems.some((p) => p.id === 'linked-copy' && /symlink/.test(p.errors.join(' '))));
});

test('revoke and refused loads are written to the security event log', () => {
  const { manager, loader } = ecosystem(root);
  const dir = writeSkill(root, 'third-party', 'temp-skill', { description: 'Use when testing security event logging for revoke and load refusal.', meta: { license: 'MIT', capabilities: ['unit-testing'] } });
  assert.ok(fs.existsSync(path.join(dir, 'SKILL.md')));
  manager.registry.rebuild();
  manager.revoke('temp-skill', 'test revoke');
  assert.throws(() => loader.load('temp-skill'), /quarantined|revoked/);
  const events = readSecurityEvents(root);
  assert.ok(events.some((e) => e.type === 'revoke' && e.id === 'temp-skill'));
  assert.ok(events.some((e) => e.type === 'load-refused' && e.id === 'temp-skill'));
});

test('GitHub installs record the resolved commit', async () => {
  const { manager } = ecosystem(root);
  manager.github = {
    fetchSkillFiles: async () => ({
      files: { 'SKILL.md': '---\nname: commit-skill\ndescription: Use when testing that GitHub installs record the resolved commit hash.\nlicense: MIT\n---\n\n# commit-skill\n' },
      ref: 'main',
      treeSha: 'tree123',
      commit: 'abcdef1234567890',
    }),
    repoMeta: async () => ({ license: { spdx_id: 'MIT' } }),
    resolveCommit: async () => 'abcdef1234567890',
  };
  const r = await manager.install('github:acme/skills/commit-skill@main');
  assert.equal(r.collection, 'quarantine');
  assert.equal(manager.lock().skills['commit-skill'].commit, 'abcdef1234567890');
});

test('a project pin overrides the global version for that project only', () => {
  const { manager, loader, registry } = ecosystem(root);
  const dir = writeSkill(root, 'third-party', 'pin-skill', { description: 'Use when testing project-level version pins in the Infaix loader.', meta: { license: 'MIT', version: '2.0.0', capabilities: ['unit-testing'] } });
  fs.writeFileSync(path.join(dir, 'skill.json'), JSON.stringify({ id: 'pin-skill', version: '2.0.0', license: 'MIT', capabilities: ['unit-testing'] }, null, 2));
  registry.rebuild();
  const backup = path.join(root, '.infaix', 'backups', 'pin-skill', 'v1');
  fs.mkdirSync(backup, { recursive: true });
  fs.writeFileSync(path.join(backup, 'SKILL.md'), '---\nname: pin-skill\ndescription: Use when testing project-level version pins in the Infaix loader.\n---\n\nPINNED-V1\n');
  const lock = manager.lock();
  lock.skills['pin-skill'] = { collection: 'third-party', version: '2.0.0', history: [{ version: '1.0.0', backup, collection: 'third-party' }] };
  manager.saveLock(lock);

  const projectA = fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-proj-a-'));
  const projectB = fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-proj-b-'));
  after(() => {
    cleanup(projectA);
    cleanup(projectB);
  });
  manager.pin('pin-skill', true, { projectDir: projectA, version: '1.0.0' });
  const loaderA = new loader.constructor({ registry, projectDir: projectA });
  const loaderB = new loader.constructor({ registry, projectDir: projectB });
  assert.match(loaderA.load('pin-skill').content, /PINNED-V1/);
  assert.equal(loaderA.load('pin-skill').version, '1.0.0');
  assert.doesNotMatch(loaderB.load('pin-skill').content, /PINNED-V1/);
});
