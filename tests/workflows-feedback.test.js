import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createEcosystem } from '../src/index.js';
import { HttpClient } from '../src/core/http.js';
import { REPO_ROOT } from '../src/core/paths.js';
import { loadWorkflow, planWorkflow, validateWorkflow, FileOwnership, LoopController, listWorkflows } from '../src/workflows/engine.js';
import { makeRoot, ecosystem, cleanup } from './helpers.js';

const http = new HttpClient({ cacheDir: null, offline: true });

test('every shipped workflow is valid and terminates', () => {
  const wfs = listWorkflows(REPO_ROOT);
  assert.ok(wfs.length >= 4);
  for (const w of wfs) assert.ok(validateWorkflow(loadWorkflow(REPO_ROOT, w.id)));
  assert.throws(() => validateWorkflow({ id: 'bad', roles: {}, stages: [], loops: [{ id: 'l' }] }), /maxIterations/);
});

test('review-improve-loop keeps the reviewer read-only and matches the skill stop rule', async () => {
  const workflow = loadWorkflow(REPO_ROOT, 'review-improve-loop');
  assert.equal(workflow.roles.reviewer.readOnly, true);
  assert.equal(workflow.roles.developer.owns, undefined);
  assert.match(workflow.roles.developer.responsibility, /should-fix/);
  assert.match(workflow.roles.developer.responsibility, /Do not start another review/);
  assert.equal(workflow.loops[0].stopWhen, 'no blocking or should-fix findings remain');
  const eco = createEcosystem({ root: REPO_ROOT, http });
  const plan = await planWorkflow('review and improve this code', workflow, eco.router, { project: { traits: [] } });
  assert.ok(plan.roles.reviewer.skills.includes('code-review'));
  assert.ok(plan.roles.developer.skills.includes('review-improve-loop'));
  assert.equal(plan.roles.reviewer.readOnly, true);
});

test('feature swarm gives each role only its own skills', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, http });
  const plan = await planWorkflow('Add a Godot inventory system with unit tests', loadWorkflow(REPO_ROOT, 'feature-swarm'), eco.router, { project: { traits: [] } });
  const all = eco.registry.all().length;
  const { researcher, architect, developer, tester, reviewer } = plan.roles;
  assert.ok(developer.skills.includes('godot-development'));
  assert.ok(tester.skills.includes('unit-testing'));
  assert.ok(!tester.skills.includes('godot-development'), 'tester does not receive engine skill');
  assert.ok(reviewer.skills.includes('code-review'));
  assert.ok(researcher.skills.includes('github-discovery'));
  assert.ok(architect.skills.includes('software-architecture'));
  for (const role of Object.values(plan.roles)) assert.ok(role.skills.length <= 2 && role.skills.length < all);
});

test('file ownership prevents overlapping claims', () => {
  const fo = new FileOwnership();
  assert.ok(fo.claim('dev', ['src/importer/**']).granted);
  const clash = fo.claim('tester', ['src/importer/parse.js']);
  assert.equal(clash.granted, false);
  assert.equal(clash.conflicts[0].heldBy, 'dev');
  assert.ok(fo.claim('tester', ['tests/**']).granted);
  assert.ok(fo.canWrite('dev', 'src/importer/a.js'));
  assert.ok(!fo.canWrite('tester', 'src/importer/a.js'));
});

test('loop controller stops on success, no progress, iteration cap and budget', () => {
  assert.equal(new LoopController({ maxIterations: 5 }).next({ passed: true }).success, true);

  const np = new LoopController({ maxIterations: 10, noProgressLimit: 2 });
  np.next({ failureSignature: 'A' });
  np.next({ failureSignature: 'A' });
  const r = np.next({ failureSignature: 'A' });
  assert.equal(r.continue, false);
  assert.match(r.reason, /no progress/);

  const cap = new LoopController({ maxIterations: 2 });
  cap.next({ failureSignature: 'A' });
  assert.match(cap.next({ failureSignature: 'B' }).reason, /iteration limit/);

  const budget = new LoopController({ maxIterations: 10, budgetTokens: 100 });
  assert.match(budget.next({ failureSignature: 'A', tokens: 150 }).reason, /budget/);

  assert.throws(() => new LoopController({ maxIterations: Infinity }));
});

const root = makeRoot({ skills: [{ id: 'ut', meta: { category: 'testing', capabilities: ['unit-testing'] } }] });
after(() => cleanup(root));

test('feedback adjusts routing within a bounded range and flags poor skills for review', async () => {
  const { feedback, router } = ecosystem(root);
  const before = (await router.route('write unit tests with jest', { external: 'never' })).selected[0].score;
  for (let i = 0; i < 6; i++) feedback.record({ task: 't', skills: ['ut'], succeeded: false, useful: false });
  const after = (await router.route('write unit tests with jest', { external: 'never' })).selected[0].score;
  assert.ok(after < before);
  assert.ok(before - after <= 0.1 + 1e-9, 'feedback influence is capped');
  assert.equal(feedback.reviewQueue()[0].id, 'ut');
});
