import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createEcosystem } from '../src/index.js';
import { HttpClient } from '../src/core/http.js';
import { REPO_ROOT } from '../src/core/paths.js';
import { reciprocalRankFusion } from '../src/discovery/fusion.js';
import { ftsAvailable, ftsCandidates } from '../src/discovery/fts.js';
import { scoreRoutingCase, summariseRouting } from '../src/benchmark/routing.js';
import { makeRoot, ecosystem, cleanup } from './helpers.js';

const gold = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'bench', 'routing-gold.json'), 'utf8'));
const offlineHttp = new HttpClient({ cacheDir: null, offline: true });

test('routing gold set stays above the regression floor', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  eco.registry.rebuild();
  const cases = [];
  for (const task of gold.tasks) {
    const result = await eco.router.route(task.task, { external: 'never', inspect: true, cache: false, project: { traits: [] } });
    cases.push(scoreRoutingCase(task, result));
    if (task.none) assert.equal(result.decision, 'none', task.task);
    for (const id of task.expect || []) assert.ok(result.selected.some((s) => s.id === id), `${task.task} missing ${id}`);
    for (const id of task.forbid || []) assert.ok(!result.selected.some((s) => s.id === id), `${task.task} unexpectedly selected ${id}`);
  }
  const summary = summariseRouting(cases);
  assert.ok(summary.accuracy >= 0.9, `gold accuracy ${summary.accuracy}`);
  assert.ok(summary.recallAt3 >= 0.9, `recall@3 ${summary.recallAt3}`);
  assert.equal(summary.llmCalls, 0);
});

test('reciprocal rank fusion prefers items ranked highly by both retrievers', () => {
  const fused = reciprocalRankFusion([
    [{ id: 'lexical-only' }, { id: 'both' }, { id: 'semantic-only' }],
    [{ id: 'both' }, { id: 'semantic-only' }, { id: 'lexical-only' }],
  ]);
  assert.equal(fused[0].id, 'both');
});

test('optional FTS5 can narrow a catalogue without becoming mandatory', async () => {
  const available = await ftsAvailable();
  if (!available) return;
  const docs = [
    { id: 'godot-development', name: 'godot-development', description: 'Godot GDScript scenes', capabilities: ['godot'] },
    { id: 'api-design', name: 'api-design', description: 'REST API design', capabilities: ['api-design'] },
  ];
  const hits = await ftsCandidates(docs, 'godot scenes', { limit: 5 });
  assert.ok(hits.some((d) => d.id === 'godot-development'));
});

const root = makeRoot({
  skills: [
    {
      id: 'review-a',
      description: 'Use when reviewing prose. Not for reviewing frontend visual design.',
      meta: { category: 'documentation', capabilities: ['technical-writing'], aliases: ['prose-review'], notWhen: ['frontend visual design'] },
    },
    {
      id: 'review-b',
      description: 'Use when reviewing frontend visual design and layout.',
      meta: { category: 'ui', capabilities: ['frontend-development'], aliases: ['visual-review'] },
    },
    {
      id: 'plain',
      description: 'Use when writing unit tests with pytest fixtures.',
      meta: { category: 'testing', capabilities: ['unit-testing'] },
    },
    {
      id: 'missing-meta',
      description: 'Use when investigating a production crash and finding the root cause of a failure.',
      meta: { category: 'debugging' },
    },
  ],
});
after(() => cleanup(root));

test('index stores routing metadata and fingerprints, never skill bodies', () => {
  const { registry } = ecosystem(root);
  const raw = fs.readFileSync(path.join(root, 'registry', 'index.json'), 'utf8');
  const skill = registry.get('review-a');
  assert.ok(skill.fingerprint);
  assert.ok(skill.aliases.includes('prose-review'));
  assert.ok(skill.notWhen.some((p) => /frontend visual design/i.test(p)));
  assert.ok(!raw.includes('## Procedure'));
  const again = registry.rebuild();
  assert.ok(again.reused >= 1);
});

test('negative triggers reject a near-neighbour skill', async () => {
  const { router } = ecosystem(root);
  const r = await router.route('review the frontend visual design of the settings page', { external: 'never', cache: false, project: { traits: [] } });
  assert.ok(r.rejected.some((x) => x.id === 'review-a' && /negative trigger/.test(x.reason)));
  assert.ok(!r.selected.some((s) => s.id === 'review-a'));
});

test('underspecified tasks return AMBIGUOUS and load nothing', async () => {
  const { router } = ecosystem(root);
  const r = await router.route('Make it better', { external: 'never', cache: false, project: { traits: [] } });
  assert.equal(r.outcome, 'AMBIGUOUS');
  assert.equal(r.decision, 'none');
  assert.equal(r.selected.length, 0);
});

test('inspector explains selection, budget and outcome without loading instructions', async () => {
  const { router, ledger } = ecosystem(root);
  const r = await router.route('write unit tests with pytest', { external: 'never', inspect: true, cache: false, project: { traits: [] } });
  assert.equal(r.outcome, 'ROUTE');
  assert.ok(r.inspector.retrieval.method.includes('bm25'));
  assert.ok(r.inspector.considered.length >= 1);
  assert.ok(r.budget.limit > 0);
  assert.equal(r.tokens.loaded, 0);
  assert.equal(ledger.entries.filter((e) => e.level === 'L2').length, 0);
});

test('route cache returns the same decision without a second discovery pass', async () => {
  const { router } = ecosystem(root);
  const first = await router.route('write unit tests with pytest', { external: 'never', cache: true, project: { traits: [] } });
  const second = await router.route('write unit tests with pytest', { external: 'never', cache: true, project: { traits: [] } });
  assert.deepEqual(second.selected.map((s) => s.id), first.selected.map((s) => s.id));
  assert.equal(second.outcome, first.outcome);
});

test('project engine traits can activate a specialist capability', async () => {
  const godotRoot = makeRoot({
    skills: [{ id: 'godot-dev', description: 'Use when building games in the Godot engine with GDScript scenes.', meta: { category: 'game-development', capabilities: ['godot'] } }],
  });
  try {
    const { router } = ecosystem(godotRoot);
    const r = await router.route('fix the player jump velocity', { external: 'never', cache: false, project: { traits: ['godot'] } });
    assert.ok(r.capabilities.some((c) => c.id === 'godot'));
    assert.deepEqual(r.selected.map((s) => s.id), ['godot-dev']);
  } finally {
    cleanup(godotRoot);
  }
});
