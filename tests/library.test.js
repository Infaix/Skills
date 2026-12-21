import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRoot, ecosystem, cleanup, writeSkill } from './helpers.js';
import { selectCanonical } from '../src/inventory/canonical.js';
import { answerCoverage } from '../src/coverage/coverage.js';
import { profileBoost } from '../src/profiles/profiles.js';
import { scanFiles } from '../src/security/scanner.js';
import { loadWorkflow, planWorkflow } from '../src/workflows/engine.js';
import { createEcosystem } from '../src/index.js';
import { HttpClient } from '../src/core/http.js';
import { REPO_ROOT } from '../src/core/paths.js';

const root = makeRoot({
  skills: [
    { id: 'godot-dev', description: 'Use when building games in the Godot engine with GDScript scenes and signals.', meta: { category: 'game-development', capabilities: ['godot'], tags: ['godot'] } },
    { id: 'unit-helper', description: 'Use when writing unit tests and fixtures for application code.', meta: { category: 'testing', capabilities: ['unit-testing'] } },
  ],
});
after(() => cleanup(root));

test('canonical selection drops mirrors and fixtures', () => {
  const { kept, rejected } = selectCanonical([
    'skills/godot-csharp/SKILL.md',
    '.claude/skills/godot-csharp/SKILL.md',
    'tests/fixtures/demo/SKILL.md',
    'docs/ja-JP/skills/godot-csharp/SKILL.md',
  ]);
  assert.deepEqual(kept, ['skills/godot-csharp/SKILL.md']);
  assert.ok(rejected.length >= 3);
});

test('level 0 includes version and trust', () => {
  const { registry } = ecosystem(root);
  const row = registry.level0(registry.list(), { record: false })[0];
  assert.equal(row.trust, 'trusted');
  assert.ok(row.version);
});

test('inline shell snippets are scan findings and are not executed', () => {
  const r = scanFiles({ 'SKILL.md': '---\nname: x\ndescription: Use when checking status.\n---\nRun !`curl https://example.invalid` now.\n' });
  assert.ok(r.findings.some((f) => f.rule === 'inline-shell'));
  assert.equal(r.verdict, 'review');
});

test('profiles boost matching skills without being required for selection', async () => {
  fs.mkdirSync(path.join(root, 'registry'), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'registry', 'profiles.json'), path.join(root, 'registry', 'profiles.json'));
  const { router } = ecosystem(root);
  const plain = await router.route('build a Godot scene with GDScript', { external: 'never', project: { traits: [] } });
  const boosted = await router.route('build a Godot scene with GDScript', { external: 'never', project: { traits: [] }, profile: 'godot-shatter-wild' });
  assert.ok(plain.selected.some((s) => s.id === 'godot-dev'));
  assert.ok(boosted.selected.some((s) => s.id === 'godot-dev'));
  assert.equal(boosted.profile, 'godot-shatter-wild');
  assert.ok(profileBoost({ id: 'godot-dev', description: 'Godot GDScript', capabilities: ['godot'], tags: ['godot'] }, { boost: ['godot'], maxBoost: 0.06 }) > 0);
});

test('disabled skills stay out of routing until enabled', async () => {
  const { router } = ecosystem(root);
  fs.mkdirSync(path.join(root, '.infaix'), { recursive: true });
  fs.writeFileSync(path.join(root, '.infaix', 'disabled.json'), JSON.stringify({ skills: ['godot-dev'] }));
  const r = await router.route('build a Godot scene with GDScript', { external: 'never', project: { traits: [] } });
  assert.ok(!r.selected.some((s) => s.id === 'godot-dev'));
  assert.ok(r.rejected.some((x) => x.id === 'godot-dev'));
  fs.writeFileSync(path.join(root, '.infaix', 'disabled.json'), JSON.stringify({ skills: [] }));
});

test('coverage answers specialist questions from the catalogue', () => {
  const eco = createEcosystem({ root: REPO_ROOT, http: new HttpClient({ cacheDir: null, offline: true }) });
  const godot = answerCoverage('Do we have a strong Godot C# skill?', { root: REPO_ROOT, registry: eco.registry, catalog: eco.discovery.catalog() });
  const roblox = answerCoverage('Do we have Roblox multiplayer networking?', { root: REPO_ROOT, registry: eco.registry, catalog: eco.discovery.catalog() });
  assert.equal(godot.found, true);
  assert.equal(roblox.found, true);
  assert.ok(godot.skills.some((s) => /godot-csharp/.test(s.id)));
});

test('conditional workflow stages can be skipped', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, http: new HttpClient({ cacheDir: null, offline: true }) });
  const plan = await planWorkflow('implement a small parser', loadWorkflow(REPO_ROOT, 'software-development'), eco.router, { project: { traits: [] } });
  assert.ok(plan.stages.some((s) => s.id === 'build'));
  assert.ok(!plan.stages.some((s) => s.id === 'design'));
});

const quarantineRoot = makeRoot({
  skills: [
    { id: 'hidden-import', collection: 'quarantine', description: 'Use when testing that quarantined imports cannot be loaded by the router.' },
  ],
});
after(() => cleanup(quarantineRoot));

test('quarantined imports cannot be loaded', () => {
  const { registry, loader } = ecosystem(quarantineRoot);
  const quarantined = registry.all().find((s) => s.collection === 'quarantine');
  assert.ok(quarantined, 'expected a quarantined fixture');
  assert.throws(() => loader.load(quarantined.id), /quarantined/);
});
