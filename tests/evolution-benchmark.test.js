import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRoot, ecosystem, cleanup } from './helpers.js';
import { clusterExecutions } from '../src/evolution/evolution.js';
import { SkillBenchmark, validateSuite } from '../src/benchmark/benchmark.js';

const root = makeRoot({
  skills: [
    { id: 'api-design', description: 'Use when designing REST API endpoints and OpenAPI contracts.', meta: { capabilities: ['api-design'], category: 'development', useWhen: ['design REST API endpoints', 'OpenAPI contracts'] } },
    { id: 'api-design-lite', collection: 'community', description: 'Use when designing REST API endpoints quickly.', meta: { capabilities: ['api-design'], category: 'development', useWhen: ['design REST API endpoints', 'OpenAPI contracts'] } },
    { id: 'flaky', collection: 'community', description: 'Use when migrating legacy cron schedules.', meta: { capabilities: [], category: 'devops' } },
    { id: 'huge', collection: 'community', description: 'Use when tuning a very large configuration.', meta: { capabilities: [], category: 'devops' }, body: 'x'.repeat(20000) },
    { id: 'unity-only', collection: 'community', description: 'Use when editing Unity prefabs.', meta: { capabilities: [], platforms: ['unity'] } },
    { id: 'hidden', collection: 'quarantine', description: 'Use when testing quarantine loading.' },
  ],
});
after(() => cleanup(root));

// These need unit tests, a capability no fixture skill covers.
const GAP_TASKS = ['Add unit tests for the invoice parser module', 'Add unit tests for the invoice parser edge cases', 'Add unit tests covering the invoice parser'];

test('clustering groups similar tasks and separates unrelated ones', () => {
  const clusters = clusterExecutions([
    { task: 'Reconcile Stripe webhook retries' },
    { task: 'Reconcile Stripe webhook retries again' },
    { task: 'Write a haiku about the sea' },
  ]);
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].members.length, 2);
});

test('evolution observes recurring gaps and does nothing without opt-in', async () => {
  const eco = ecosystem(root);
  for (const task of GAP_TASKS) eco.feedback.record({ task, skills: [], succeeded: true, toolSequence: ['read', 'edit', 'test'] });
  eco.feedback.record({ task: 'Add unit tests for the invoice parser rounding', skills: [], succeeded: true });
  for (let i = 0; i < 3; i++) eco.feedback.record({ task: `Design REST API endpoints for invoices variant ${i}`, skills: [], succeeded: true });
  const report = eco.evolution.observe();
  const gap = report.findings.find((f) => f.type === 'gap');
  assert.ok(gap, JSON.stringify(report.findings));
  assert.ok(gap.runs >= 3);
  assert.ok(report.findings.some((f) => f.type === 'tool-sequence'));
  // Tasks an installed skill already covers are a routing miss, not a gap.
  const miss = report.findings.find((f) => f.type === 'routing-miss');
  assert.ok(miss?.skills.includes('api-design'), JSON.stringify(report.findings));

  const disabled = await eco.evolution.propose();
  assert.equal(disabled.status, 'disabled');
  assert.equal(eco.evolution.candidates().length, 0);
  assert.ok(!fs.existsSync(path.join(root, 'skills', 'experimental')) || fs.readdirSync(path.join(root, 'skills', 'experimental')).length === 0);
});

test('a single successful run is never enough to propose a skill', () => {
  const other = makeRoot({});
  try {
    const eco = ecosystem(other);
    eco.feedback.record({ task: 'Unique task done once', skills: [], succeeded: true });
    assert.equal(eco.evolution.observe().findings.length, 0);
  } finally {
    cleanup(other);
  }
});

test('proposals stay experimental drafts and cannot be approved without validation and benchmark', async () => {
  const eco = ecosystem(root);
  for (const task of GAP_TASKS) eco.feedback.record({ task, skills: [], succeeded: true });
  const result = await eco.evolution.propose({ enabled: true });
  assert.equal(result.status, 'proposed');
  const c = result.created.find((x) => x.kind === 'new-skill');
  assert.ok(c?.skillId, JSON.stringify(result.created));
  assert.equal(eco.registry.get(c.skillId).collection, 'experimental');

  // Draft still has TODO markers, so validation fails.
  const v = await eco.evolution.validate(c.id);
  assert.equal(v.pass, false);
  assert.throws(() => eco.evolution.approve(c.id, { by: 'cedric' }), /not passed static validation/);

  // Fill in the procedure; validation passes but approval still needs a benchmark.
  const file = path.join(root, 'skills', 'experimental', c.skillId, 'SKILL.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/TODO: [^\n]*/g, 'Cover rounding and missing fields with focused test cases.'));
  const validated = await eco.evolution.validate(c.id);
  assert.equal(validated.pass, true, JSON.stringify(validated.checks));
  assert.throws(() => eco.evolution.approve(c.id, { by: 'cedric' }), /conclusive execution benchmark/);

  eco.evolution.recordBenchmark(c.id, { verdict: 'inconclusive' });
  assert.throws(() => eco.evolution.approve(c.id, { by: 'cedric' }), /conclusive/);
  eco.evolution.recordBenchmark(c.id, { verdict: 'worse' });
  assert.throws(() => eco.evolution.approve(c.id, { by: 'cedric' }), /worse/);

  eco.evolution.recordBenchmark(c.id, { verdict: 'better' });
  assert.throws(() => eco.evolution.approve(c.id, {}), /--by/);
  const approved = eco.evolution.approve(c.id, { by: 'cedric' });
  assert.equal(approved.published.to, 'official');
  assert.equal(eco.registry.get(c.skillId).collection, 'official');
});

test('outdated skills get an improvement fork; the trusted original is untouched', async () => {
  const eco = ecosystem(root);
  const before = fs.readFileSync(path.join(root, 'skills', 'community', 'flaky', 'SKILL.md'), 'utf8');
  for (let i = 0; i < 4; i++) eco.feedback.record({ task: `Migrate legacy cron schedules batch ${'x'.repeat(i % 2)}`, skills: ['flaky'], succeeded: i === 0 });
  const report = eco.evolution.observe();
  assert.ok(report.findings.some((f) => f.type === 'outdated' && f.skill === 'flaky'), JSON.stringify(report.findings));
  const result = await eco.evolution.propose({ enabled: true });
  const imp = result.created.find((x) => x.kind === 'improvement');
  assert.ok(imp);
  assert.equal(eco.registry.get(imp.skillId).collection, 'experimental');
  assert.equal(fs.readFileSync(path.join(root, 'skills', 'community', 'flaky', 'SKILL.md'), 'utf8'), before);
  assert.equal((await eco.evolution.validate(imp.id)).pass, false);
});

test('health labels redundant, expensive, poor and incompatible skills from metadata only', () => {
  const eco = ecosystem(root);
  for (let i = 0; i < 6; i++) eco.feedback.record({ task: 'migrate cron', skills: ['flaky'], succeeded: i < 2, useful: false });
  const reads = [];
  const original = fs.readFileSync;
  fs.readFileSync = (...a) => {
    reads.push(String(a[0]));
    return original(...a);
  };
  let report;
  try {
    report = eco.health.report({ projectTraits: ['node'] });
  } finally {
    fs.readFileSync = original;
  }
  assert.ok(!reads.some((f) => f.endsWith('SKILL.md')), 'health must not read skill bodies');
  const by = Object.fromEntries(report.skills.map((s) => [s.id, s.labels]));
  assert.ok(by['api-design-lite'].includes('redundant'));
  assert.ok(!by['api-design'].includes('redundant'));
  assert.ok(by.huge.includes('expensive'));
  assert.ok(by.flaky.includes('needs-improvement'));
  assert.ok(by['unity-only'].includes('incompatible'));
  assert.ok(by['api-design'].includes('unproven'));
});

const runsFor = (condition, completions, tokens, reps = 3, tasks = ['t1', 't2', 't3']) => {
  const out = [];
  for (let rep = 1; rep <= reps; rep++) tasks.forEach((task, i) => out.push({ task, condition, repetition: rep, completed: completions[i], checksPassed: completions[i], tokens, model: 'm1' }));
  return out;
};

test('benchmark verdicts need repeated runs and compare with and without the skill', () => {
  const bench = new SkillBenchmark({ root });
  const single = bench.analyseRuns([...runsFor('without-skill', [false, false, false], 1000, 1), ...runsFor('with-skill', [true, true, true], 1200, 1)]);
  assert.equal(single.comparison.verdict, 'inconclusive');

  const better = bench.analyseRuns([...runsFor('without-skill', [false, false, true], 1000), ...runsFor('with-skill', [true, true, true], 1200)]);
  assert.equal(better.comparison.verdict, 'better');
  assert.equal(better.conditions['with-skill'].completionRate, 1);
  assert.deepEqual(better.conditions['with-skill'].models, ['m1']);

  const worse = bench.analyseRuns([...runsFor('without-skill', [true, true, true], 1000), ...runsFor('with-skill', [false, true, true], 1100)]);
  assert.equal(worse.comparison.verdict, 'worse');

  const costly = bench.analyseRuns([...runsFor('without-skill', [true, true, true], 1000), ...runsFor('with-skill', [true, true, true], 3000)]);
  assert.equal(costly.comparison.verdict, 'no-benefit-costly');
});

test('live benchmark evaluates checks itself and requires a runner', async () => {
  const bench = new SkillBenchmark({ root });
  const suite = {
    id: 'fixture',
    tasks: [
      { id: 'a', prompt: 'write a.txt', checks: [{ type: 'file-contains', path: 'a.txt', text: 'ok' }] },
      { id: 'b', prompt: 'write b.txt', checks: [{ type: 'file-exists', path: 'b.txt' }] },
    ],
  };
  assert.deepEqual(validateSuite(suite), []);
  assert.ok(validateSuite({ id: 'x', tasks: [] }).length);
  await assert.rejects(() => bench.run(suite, {}), /runner/);
  await assert.rejects(() => bench.run(suite, { runner: async () => ({}), repetitions: 1 }), /repetitions/);

  // The runner claims nothing; checks decide. With the skill, files are written.
  const runner = async ({ task, condition, workdir }) => {
    if (condition === 'with-skill' || task.id === 'b') fs.writeFileSync(path.join(workdir, `${task.id}.txt`), 'ok');
    return { tokens: condition === 'with-skill' ? 900 : 700, toolCalls: 2, model: 'fixture' };
  };
  const result = await bench.run(suite, { runner, skill: 'api-design', repetitions: 3 });
  assert.equal(result.conditions['without-skill'].completionRate, 0.5);
  assert.equal(result.conditions['with-skill'].completionRate, 1);
  assert.equal(result.comparison.verdict, 'better');
  assert.equal(bench.latestBySkill()['api-design'].verdict, 'better');
});

test('loader refuses quarantined skills and never executes', () => {
  const eco = ecosystem(root);
  assert.throws(() => eco.loader.load('hidden'), /quarantined/);
  const loaded = eco.loader.load('api-design');
  assert.equal(loaded.executes, false);
  assert.ok(loaded.content.includes('api-design') || loaded.alreadyLoaded);
});
