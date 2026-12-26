import test from 'node:test';
import assert from 'node:assert/strict';
import { containsPhrase, normalize, tokenize } from '../src/core/text.js';
import { parseFrontmatter } from '../src/core/frontmatter.js';
import { extractCapabilities } from '../src/router/capabilities.js';
import { chooseWithinBudget, resolveDependencies } from '../src/router/select.js';
import { cleanup, ecosystem, makeRoot, writeSkill } from './helpers.js';

const caps = (task) => extractCapabilities(task).map((c) => c.id);

test('ordinary wording reaches the right capability', () => {
  const cases = {
    'could someone inject SQL here': 'security-review',
    'which ORM should we use': 'technology-comparison',
    'users complain the game stutters': 'performance-profiling',
    'fix the failing login test': 'test-repair-loop',
    'the build on main is red, get it green': 'test-repair-loop',
    'the export job stopped working, figure out why': 'root-cause-analysis',
    'there is duplicated code across these services': 'refactoring',
  };
  for (const [task, cap] of Object.entries(cases)) assert.ok(caps(task).includes(cap), `${task}: ${caps(task)}`);
  assert.ok(!caps('could someone inject SQL here').includes('database-development'));
  assert.ok(!caps('set up dependency injection in the service layer').includes('security-review'));
});

test('a multi-word phrase does not match the start of a longer word', () => {
  assert.ok(!containsPhrase(normalize('use the code reviewer role'), 'code review'));
  assert.ok(containsPhrase(normalize('add more unit tests'), 'unit test'));
  assert.ok(containsPhrase(normalize('two code reviews'), 'code review'));
});

test('singular and plural share a stem, unrelated words do not', () => {
  for (const [a, b] of [['file', 'files'], ['type', 'types'], ['message', 'messages'], ['process', 'processes'], ['crash', 'crashes']]) {
    assert.deepEqual(tokenize(a), tokenize(b), `${a}/${b}`);
  }
  assert.notDeepEqual(tokenize('station'), tokenize('state'));
});

test('frontmatter keeps version-like scalars and unindented lists', () => {
  const { data } = parseFrontmatter('---\nversion: 1.10\ncode: 007\ncount: 12\nratio: 0.5\ntriggers:\n- a\n- b\n---\nbody\n');
  assert.deepEqual(data, { version: '1.10', code: '007', count: 12, ratio: 0.5, triggers: ['a', 'b'] });
});

test('dependencies load before a dependent that was also chosen', () => {
  const b = { id: 'b' };
  const a = { id: 'a', dependencies: ['b'] };
  const a2 = { ...a, trust: 'official' };
  const out = resolveDependencies({ chosen: [a2, b], get: () => b, allowed: new Set([undefined]), disabled: new Set() });
  assert.deepEqual(out.sorted.map((s) => s.id), ['b', 'a']);
  assert.deepEqual(out.order, []);
});

test('an over-budget skill is reported dropped once', () => {
  const metas = {
    small1: { id: 'small1', capabilities: ['x'], contextTokens: { full: 10 } },
    small2: { id: 'small2', capabilities: ['y'], contextTokens: { full: 10 } },
    big: { id: 'big', capabilities: ['z'], contextTokens: { full: 500 } },
  };
  const evaluations = new Map(Object.values(metas).map((m) => [m.id, { score: 1, covers: m.capabilities }]));
  const { dropped } = chooseWithinBudget({ forced: [], shortlist: new Set(['big', 'small1', 'small2']), evaluations, get: (id) => metas[id], required: ['x', 'y', 'z'], maxSkills: 4, budgetTokens: 100 });
  assert.deepEqual(dropped.map((d) => d.id), ['big']);
});

test('confidence, negative triggers and a broken sidecar', async () => {
  const root = makeRoot({
    skills: [
      { id: 'tdd-main', meta: { capabilities: ['unit-testing'], dependencies: ['base'] } },
      { id: 'base', meta: { capabilities: ['documentation-research'] } },
      { id: 'gated', collection: 'approved', meta: { capabilities: ['unit-testing'], useWhen: ['gizmo suite'], notWhen: ['legacy gizmo'] } },
    ],
  });
  try {
    writeSkill(root, 'official', 'broken', { meta: { id: 42, references: { r: null } } });
    const { router } = ecosystem(root, { offline: true });
    const route = (task, opts) => router.route(task, { external: 'never', project: { traits: [] }, ...opts });

    const withDep = await route('write unit tests for the parser', { cache: false });
    assert.equal(withDep.selected[0].id, 'base');
    assert.equal(withDep.confidence, withDep.selected.find((s) => s.id === 'tdd-main').score);

    const negative = await route('write unit tests for the legacy gizmo suite', { cache: false });
    assert.ok(!negative.selected.some((s) => s.id === 'gated'));
  } finally {
    cleanup(root);
  }
});
