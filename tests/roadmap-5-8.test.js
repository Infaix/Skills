import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeRoot, ecosystem, cleanup } from './helpers.js';
import { createEcosystem } from '../src/index.js';
import { HttpClient } from '../src/core/http.js';
import { REPO_ROOT } from '../src/core/paths.js';
import { loadWorkflow, planWorkflow } from '../src/workflows/engine.js';
import { createRoleWorktrees, removeRoleWorktrees } from '../src/workflows/worktrees.js';
import { importTraces } from '../src/execution/traces.js';
import { SkillBenchmark } from '../src/benchmark/benchmark.js';
import { createUiServer } from '../src/ui/server.js';
import { hashSkillDir } from '../src/registry/metadata.js';
import { run as localRun } from '../bench/runners/local.mjs';

const http = new HttpClient({ cacheDir: null, offline: true });

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return result.stdout;
}

test('skill-resolve stays at three read-only roles and a simple task stays single-agent', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, http });
  const resolve = await planWorkflow('find a GitHub skill for terratest module testing', loadWorkflow(REPO_ROOT, 'skill-resolve'), eco.router, { project: { traits: [] } });
  assert.equal(Object.keys(resolve.roles).length, 3);
  assert.ok(Object.values(resolve.roles).every((role) => role.readOnly));
  const simple = await planWorkflow('write unit tests', loadWorkflow(REPO_ROOT, 'feature-swarm'), eco.router, { project: { traits: [] } });
  assert.equal(simple.refused, true);
  assert.equal(simple.mode, 'single');
  const swarm = await planWorkflow('Add a Godot inventory system with unit tests', loadWorkflow(REPO_ROOT, 'feature-swarm'), eco.router, { project: { traits: [] } });
  assert.ok(swarm.gates.some((g) => g.type === 'review'));
  assert.ok(swarm.gates.some((g) => g.type === 'merge'));
});

test('worktrees isolate parallel writers and clean up in a temporary repository', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-wt-'));
  after(() => cleanup(repo));
  git(repo, ['init']);
  git(repo, ['config', 'user.email', 'test@example.com']);
  git(repo, ['config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(repo, 'README.md'), 'temp\n');
  git(repo, ['add', 'README.md']);
  git(repo, ['commit', '-m', 'init']);
  const roles = {
    developer: { owns: ['src/**'], readOnly: false },
    tester: { owns: ['tests/**'], readOnly: false },
    reviewer: { owns: [], readOnly: true },
  };
  const created = createRoleWorktrees({ repoDir: repo, workflowId: 'feature-swarm', roles });
  assert.equal(created.length, 2);
  assert.ok(created.every((tree) => fs.existsSync(tree.path)));
  fs.writeFileSync(path.join(repo, 'dirty.txt'), 'nope');
  assert.throws(() => createRoleWorktrees({ repoDir: repo, workflowId: 'other', roles }), /dirty/);
  const removed = removeRoleWorktrees({ repoDir: repo, worktrees: created });
  assert.equal(removed.removed, 2);
  assert.ok(created.every((tree) => !fs.existsSync(tree.path)));
});

test('imported traces become feedback entries', () => {
  const root = makeRoot({});
  after(() => cleanup(root));
  const { feedback } = ecosystem(root);
  const traces = importTraces('{"prompt":"write unit tests for the parser","skills":["unit-testing"],"success":true}\n{"task":"fix the Godot jump","skill":"godot-development","succeeded":false}', { host: 'cursor' });
  assert.equal(traces.length, 2);
  for (const entry of traces) feedback.record(entry);
  assert.equal(feedback.entries().length, 2);
  assert.equal(feedback.entries()[0].skills[0], 'unit-testing');
});

test('head-to-head skill comparison is inconclusive without enough runs', () => {
  const root = makeRoot({});
  after(() => cleanup(root));
  const bench = new SkillBenchmark({ root });
  const short = bench.compareSkills([
    { task: 't1', condition: 'tdd', repetition: 1, completed: true, checksPassed: true, tokens: 10 },
    { task: 't1', condition: 'unit-testing', repetition: 1, completed: false, checksPassed: false, tokens: 10 },
  ], 'tdd', 'unit-testing');
  assert.equal(short.verdict, 'inconclusive');

  const runs = [];
  for (let rep = 1; rep <= 3; rep++) {
    for (const task of ['t1', 't2']) {
      runs.push({ task, condition: 'tdd', repetition: rep, completed: true, checksPassed: true, tokens: 12 });
      runs.push({ task, condition: 'unit-testing', repetition: rep, completed: false, checksPassed: false, tokens: 10 });
    }
  }
  const full = bench.compareSkills(runs, 'tdd', 'unit-testing');
  assert.equal(full.verdict, 'tdd');
  assert.equal(full.conditions.tdd.completionRate, 1);
});

test('local reference runner can complete the invoice suite with the skill', async () => {
  const root = makeRoot({});
  after(() => cleanup(root));
  const bench = new SkillBenchmark({ root });
  const suite = bench.loadSuite(path.join(REPO_ROOT, 'bench', 'skill-suite.json'));
  const result = await bench.run(suite, { runner: localRun, skill: 'api-design', repetitions: 3 });
  assert.equal(result.conditions['with-skill'].completionRate, 1);
  assert.equal(result.conditions['without-skill'].completionRate, 0);
});

test('local UI serves registry data and refuses approve without a named reviewer', async () => {
  const root = makeRoot({
    skills: [{ id: 'api-design', description: 'Use when designing REST APIs, endpoints and request contracts.', meta: { capabilities: ['api-design'] } }],
  });
  after(() => cleanup(root));
  const eco = ecosystem(root);
  const ui = createUiServer(eco, { port: 0 });
  const address = await ui.listen();
  try {
    const overview = await fetch(`http://127.0.0.1:${address.port}/api/overview`).then((r) => r.json());
    assert.ok(overview.skills >= 1);
    const skills = await fetch(`http://127.0.0.1:${address.port}/api/skills`).then((r) => r.json());
    assert.ok(skills.some((s) => s.id === 'api-design'));
    const denied = await fetch(`http://127.0.0.1:${address.port}/api/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'api-design' }) });
    assert.equal(denied.status, 400);
    const page = await fetch(`http://127.0.0.1:${address.port}/`).then((r) => r.text());
    assert.match(page, /Infaix Skills/);
  } finally {
    await ui.close();
  }
});

test('GitHub install records a content hash and a moved pin fails loudly', async () => {
  const root = makeRoot({});
  after(() => cleanup(root));
  const { manager } = ecosystem(root);
  manager.github = {
    fetchSkillFiles: async () => ({
      files: { 'SKILL.md': '---\nname: hash-skill\ndescription: Use when testing content hashes on GitHub skill installs.\nlicense: MIT\n---\n\n# hash\n' },
      ref: 'main',
      treeSha: 'tree123',
      commit: 'aaaaaaaaaaaaaaaa',
    }),
    repoMeta: async () => ({ license: { spdx_id: 'MIT' } }),
    resolveCommit: async () => 'aaaaaaaaaaaaaaaa',
  };
  const installed = await manager.install('github:acme/skills/hash-skill@main');
  const loc = manager.locate(installed.id);
  assert.equal(manager.lock().skills[installed.id].contentHash, hashSkillDir(loc.dir));
  manager.github.fetchSkillFiles = async () => ({
    files: { 'SKILL.md': '---\nname: hash-skill\ndescription: Use when testing content hashes on GitHub skill installs.\nlicense: MIT\n---\n\n# changed\n' },
    ref: 'aaaaaaaaaaaaaaaa',
    treeSha: 'tree999',
    commit: 'bbbbbbbbbbbbbbbb',
  });
  await assert.rejects(() => manager.update(installed.id, { ref: 'aaaaaaaaaaaaaaaa', force: true }), /moved ref|resolved to/);
});
