import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanup, ecosystem, makeRoot } from './helpers.js';
import { importTraces } from '../src/execution/traces.js';
import { captureClaudeSession } from '../src/integrations/feedback-hook.js';
import { hostStatus, installHost } from '../src/integrations/hosts.js';
import { installOpenCode } from '../src/integrations/opencode/install.js';
import { createRoleWorktrees, removeRoleWorktrees } from '../src/workflows/worktrees.js';
import { FileOwnership, LoopController } from '../src/workflows/engine.js';
import { SkillBenchmark } from '../src/benchmark/benchmark.js';
import { scoreRoutingCase } from '../src/benchmark/routing.js';

const temp = (prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  after(() => cleanup(dir));
  return dir;
};
const root = (opts) => {
  const dir = makeRoot(opts);
  after(() => cleanup(dir));
  return dir;
};

test('unknown outcomes are stored as null and never reach ranking stats', () => {
  const { feedback } = ecosystem(root({ skills: [{ id: 'alpha' }] }));
  for (let i = 0; i < 6; i++) feedback.record({ task: 't', skills: ['alpha'] });
  const stats = feedback.forSkill('alpha');
  assert.equal(feedback.entries()[0].succeeded, null);
  assert.equal(stats.runs, 0);
  assert.equal(stats.unknown, 6);
  assert.equal(stats.needsReview, false);
  assert.equal(feedback.record({ task: 't', succeeded: 'false' }).succeeded, false);
});

test('a torn feedback line, odd skill ids and non-arrays do not break the store', () => {
  const { feedback } = ecosystem(root({}));
  feedback.record({ task: 'a', skills: ['x'], succeeded: true });
  fs.appendFileSync(feedback.file, '{"task":"torn');
  feedback.record({ task: 'b', skills: '__proto__', succeeded: true, betterAlternative: 'y' });
  feedback.record({ task: 'c', skills: 5, succeeded: true });
  assert.equal(feedback.entries().length, 3);
  assert.equal(feedback.stats().__proto__.runs, 1);
});

test('trace import keeps good records and does not invent failures', () => {
  const raw = '{"task":"one","messages":[null]}\n{bad\n{"task":"two","success":false}\n';
  const out = importTraces(raw);
  assert.deepEqual(out.map((e) => e.succeeded), [null, false]);
  assert.equal(importTraces('{"traces":"x","task":"t"}').length, 1);
  assert.throws(() => importTraces('not json'), /No JSON/);
});

test('session-end capture records loaded skills once, with unknown outcome', () => {
  const dir = root({ skills: [{ id: 'alpha' }, { id: 'beta' }] });
  const eco = ecosystem(dir);
  const transcript = path.join(dir, 't.jsonl');
  const use = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  fs.writeFileSync(transcript, [
    { type: 'user', message: { content: '<command-name>x</command-name>' } },
    { type: 'user', message: { content: 'write the parser' } },
    use('1', 'Bash', { command: 'node "C:/r/src/cli.js" load alpha' }),
    use('2', 'Skill', { skill: 'beta' }),
    use('3', 'Skill', { skill: 'superpowers:other' }),
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: '2', is_error: true }] } },
  ].map((r) => JSON.stringify(r)).join('\n'));
  const input = { session_id: 's1', transcript_path: transcript };
  const entry = captureClaudeSession(eco, input);
  assert.deepEqual([entry.task, entry.skills, entry.succeeded], ['write the parser', ['alpha'], null]);
  assert.equal(captureClaudeSession(eco, input), null);
});

test('the hook script runs as an entry point and exits cleanly', () => {
  const script = fileURLToPath(new URL('../src/integrations/feedback-hook.js', import.meta.url));
  const run = spawnSync(process.execPath, [script], { input: '{}', encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, '');
});

test('reference loads are marked as not executing', () => {
  const { loader } = ecosystem(root({ skills: [{ id: 'alpha', files: { 'references/a.md': 'ref\n' } }] }));
  assert.equal(loader.load('alpha', { ref: 'a.md' }).executes, false);
});

test('install survives $ and apostrophes in the registry path, and status spots a stale copy', () => {
  const base = temp("infaix o'$$-");
  const src = path.join(base, 'skills', 'official', 'infaix-router');
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'SKILL.md'), 'run {{INFAIX_CLI}} route\n');
  const dir = temp('infaix-host-');
  const { dest } = installHost({ root: base, host: 'claude-code', dir });
  assert.ok(fs.readFileSync(path.join(dest, 'SKILL.md'), 'utf8').includes(path.join(base, 'src', 'cli.js')));
  assert.equal(hostStatus({ root: base, dir })['claude-code'].project.current, true);
  assert.equal(hostStatus({ root: dir, dir })['claude-code'].project.current, false);
  installOpenCode({ root: base, dir });
  const shim = path.join(dir, '.opencode', 'plugins', 'infaix-skills.js');
  assert.equal(spawnSync(process.execPath, ['--check', shim]).status, 0);
  assert.ok(fs.readFileSync(shim, 'utf8').includes(pathToFileURL(base).href));
});

test('cleaning worktrees keeps uncommitted and unmerged work; failed creation rolls back', () => {
  const repo = temp('infaix-wt2-');
  const git = (cwd, ...args) => {
    const r = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=T', ...args], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git(repo, 'init');
  git(repo, 'commit', '--allow-empty', '-m', 'init');
  const roles = { dirty: { owns: ['a'] }, ahead: { owns: ['b'] } };
  const [dirty, ahead] = createRoleWorktrees({ repoDir: repo, workflowId: 'w', roles });
  fs.writeFileSync(path.join(dirty.path, 'wip.txt'), 'wip');
  git(ahead.path, 'commit', '--allow-empty', '-m', 'work');
  const result = removeRoleWorktrees({ repoDir: repo, worktrees: [dirty, ahead] });
  assert.equal(result.removed, 0);
  assert.ok(fs.existsSync(path.join(dirty.path, 'wip.txt')));
  assert.ok(git(repo, 'branch', '--list', ahead.branch));

  assert.throws(() => createRoleWorktrees({ repoDir: repo, workflowId: 'x', roles: { ok: { owns: ['a'] }, 'bad..name': { owns: ['b'] } }, allowDirty: true }));
  assert.equal(git(repo, 'branch', '--list', 'infaix/x-ok-*'), '');
});

test('loop limits and ownership overlap are strict', () => {
  assert.throws(() => new LoopController({ noProgressLimit: 0 }), /noProgressLimit/);
  assert.equal(FileOwnership.overlaps('Src/a', 'src'), process.platform !== 'linux');
});

test('a rejected or edited-after-validation candidate cannot be approved', () => {
  const dir = root({ skills: [{ id: 'cand', collection: 'experimental' }] });
  const { evolution } = ecosystem(dir);
  const candidate = (extra) => evolution.save([{ id: 'c', skillId: 'cand', status: 'validated', validation: { pass: true, contentHash: 'stale' }, ...extra }]);
  candidate({});
  assert.throws(() => evolution.approve('c', { by: 't', benchmark: { verdict: 'better' } }), /changed since validation/);
  candidate({ status: 'rejected' });
  assert.throws(() => evolution.approve('c', { by: 't', benchmark: { verdict: 'better' } }), /rejected/);
  candidate({ validation: { pass: true } });
  assert.throws(() => evolution.approve('c', { by: 't', benchmark: {} }), /conclusive/);
});

test('benchmark tolerates a silent runner or broken check, and picks the latest result by time', async () => {
  const dir = root({});
  const bench = new SkillBenchmark({ root: dir });
  const suite = { id: 's', tasks: [{ id: 't', prompt: 'p', checks: [{ type: 'command-succeeds', command: 'x' }] }] };
  const result = await bench.run(suite, { runner: async () => undefined, runCommand: () => { throw new Error('boom'); }, repetitions: bench.config.minRunsPerCondition });
  assert.ok(result.runs.every((r) => !r.completed && r.error));
  fs.writeFileSync(path.join(bench.dir, 'a-k-2.json'), JSON.stringify({ skill: 'k', at: '2026-02-01', comparison: { verdict: 'worse' } }));
  fs.writeFileSync(path.join(bench.dir, 'b-k-1.json'), JSON.stringify({ skill: 'k', at: '2026-01-01', comparison: { verdict: 'better' } }));
  assert.equal(bench.latestBySkill().k.verdict, 'worse');
});

test('recall@1 counts only the top-ranked skill', () => {
  const result = { selected: [{ id: 'b' }, { id: 'a' }], inspector: { considered: [{ id: 'b', score: 2 }, { id: 'a', score: 1 }] } };
  const scored = scoreRoutingCase({ expect: ['a'] }, result);
  assert.deepEqual([scored.recall1, scored.recall3], [0, 1]);
});
