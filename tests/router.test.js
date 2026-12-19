import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createEcosystem } from '../src/index.js';
import { HttpClient } from '../src/core/http.js';
import { REPO_ROOT } from '../src/core/paths.js';
import { makeRoot, ecosystem, cleanup } from './helpers.js';

const suite = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'bench', 'tasks.json'), 'utf8')).tasks;
const offlineHttp = new HttpClient({ cacheDir: null, offline: true });

test('routing accuracy on the benchmark suite (real registry)', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  const failures = [];
  for (const t of suite) {
    const r = await eco.router.route(t.task, { external: 'never', project: { traits: [] } });
    const ids = r.selected.map((s) => s.id);
    if (t.none && r.decision !== 'none') failures.push(`${t.task}: expected none, got ${ids}`);
    for (const e of t.expect || []) if (!ids.includes(e)) failures.push(`${t.task}: missing ${e} (got ${ids})`);
    for (const f of t.forbid || []) if (ids.includes(f)) failures.push(`${t.task}: forbidden ${f}`);
  }
  const accuracy = 1 - failures.length / suite.length;
  assert.ok(accuracy >= 0.95, `accuracy ${accuracy.toFixed(2)}\n${failures.join('\n')}`);
});

test('router selects a small set, never more than maxSkills', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, http: offlineHttp });
  for (const t of suite) {
    const r = await eco.router.route(t.task, { external: 'never', maxSkills: 3, project: { traits: [] } });
    assert.ok(r.selected.filter((s) => s.reason !== 'dependency').length <= 3);
  }
});

const root = makeRoot({
  skills: [
    { id: 'ut-a', meta: { category: 'testing', capabilities: ['unit-testing'], conflicts: ['ut-b'] } },
    { id: 'ut-b', meta: { category: 'testing', capabilities: ['unit-testing', 'regression-testing'] } },
    { id: 'loop', meta: { category: 'loops', capabilities: ['test-repair-loop'], dependencies: ['debug', 'ghost'] } },
    { id: 'debug', meta: { category: 'debugging', capabilities: ['root-cause-analysis'] } },
    { id: 'big', meta: { category: 'ai-ml', capabilities: ['rag'] }, body: 'x'.repeat(80000) },
    { id: 'exp-godot', collection: 'experimental', meta: { category: 'game-development', capabilities: ['godot'] } },
    { id: 'bad', collection: 'quarantine', meta: { capabilities: ['godot'] } },
  ],
});
after(() => cleanup(root));

test('no skill when nothing relevant is installed, with generation suggested only if nothing exists anywhere', async () => {
  const { router } = ecosystem(root);
  const r = await router.route('Build a Godot platformer level', { external: 'auto', project: { traits: [] } });
  assert.equal(r.decision, 'none');
  assert.deepEqual(r.uncovered, ['godot']);
  assert.ok(r.suggestions.generate, 'generation suggested when no candidate exists anywhere');
});

test('experimental skills are only routable on opt-in; quarantined never', async () => {
  const { router } = ecosystem(root);
  const r = await router.route('Build a Godot platformer level', { includeExperimental: true, external: 'never', project: { traits: [] } });
  assert.deepEqual(r.selected.map((s) => s.id), ['exp-godot']);
  const forced = await router.route('anything at all here', { userSelected: ['bad'], external: 'never' });
  assert.ok(forced.rejected.some((x) => x.id === 'bad' && /trust/.test(x.reason)));
});

test('dependencies are resolved and missing ones reported', async () => {
  const { router } = ecosystem(root);
  const r = await router.route('make the failing tests pass', { external: 'never', project: { traits: [] } });
  assert.deepEqual(r.selected.map((s) => s.id), ['debug', 'loop']);
  assert.ok(r.dependencies.some((d) => d.missing && d.dependency === 'ghost'));
  assert.equal(r.plan.steps[0].phase, 'prerequisite');
});

test('redundant skills are not added once capabilities are covered', async () => {
  const { router } = ecosystem(root);
  const r = await router.route('write unit tests with jest and add regression tests', { external: 'never', project: { traits: [] } });
  assert.deepEqual(r.selected.map((s) => s.id), ['ut-b'], 'the skill covering both capabilities wins alone');
});

test('declared conflicts are detected and resolved', async () => {
  const { router } = ecosystem(root);
  const r = await router.route('write unit tests with jest and add regression tests', { userSelected: ['ut-a'], external: 'never', project: { traits: [] } });
  assert.equal(r.conflicts.length, 1);
  assert.deepEqual(r.conflicts[0].between.sort(), ['ut-a', 'ut-b']);
  const ids = r.selected.map((s) => s.id);
  assert.ok(ids.includes('ut-a'), 'user-selected skill is kept');
  assert.ok(!ids.includes('ut-b'), 'conflicting automatic selection is dropped');
});

test('user-selected skills conflict check, and explicitly disabled skills are excluded', async () => {
  const { router } = ecosystem(root);
  const r = await router.route('write unit tests with jest', { disabled: ['ut-a', 'ut-b'], external: 'never', project: { traits: [] } });
  assert.equal(r.decision, 'none');
  assert.ok(r.rejected.some((x) => x.id === 'ut-a' && x.reason === 'explicitly disabled'));
  const sel = await router.route('write unit tests with jest', { userSelected: ['ut-a'], external: 'never', project: { traits: [] } });
  assert.ok(sel.selected.some((s) => s.id === 'ut-a' && s.reason === 'user-selected'));
});

test('token budget excludes oversized skills', async () => {
  const { router } = ecosystem(root);
  const r = await router.route('build a rag retrieval system with embeddings', { budgetTokens: 5000, external: 'never', project: { traits: [] } });
  assert.ok(!r.selected.some((s) => s.id === 'big'));
  const ok = await router.route('build a rag retrieval system with embeddings', { budgetTokens: 50000, external: 'never', project: { traits: [] } });
  assert.ok(ok.selected.some((s) => s.id === 'big'));
});

test('routing never loads instructions unless asked, and loads only selected skills', async () => {
  const { router, ledger } = ecosystem(root);
  const r = await router.route('make the failing tests pass', { external: 'never', project: { traits: [] } });
  assert.equal(r.tokens.loaded, 0);
  assert.equal(ledger.entries.filter((e) => e.level === 'L2').length, 0);
  const loaded = await router.route('make the failing tests pass', { external: 'never', load: true, project: { traits: [] } });
  assert.deepEqual(loaded.loaded.map((l) => l.id), ['debug', 'loop']);
  assert.deepEqual(ledger.entries.filter((e) => e.level === 'L2').map((e) => e.label), ['debug', 'loop']);
});

test('external candidates are suggestions only, never selected', async () => {
  const { router } = ecosystem(root, {
    routes: { 'skills.sh/api/search': { skills: [{ id: 'o/r/godot-pro', source: 'o/r', skillId: 'godot-pro', name: 'godot-pro', installs: 1 }] } },
  });
  const r = await router.route('Build a Godot platformer level', { external: 'auto', project: { traits: [] } });
  assert.equal(r.decision, 'none');
  assert.ok(r.suggestions.external.some((s) => s.id === 'o/r/godot-pro' && /approval/.test(s.action)));
});
