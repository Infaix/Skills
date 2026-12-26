import fs from 'node:fs';
import path from 'node:path';
import { readJson, statePaths, writeJson } from '../core/paths.js';

export const CONDITIONS = ['without-skill', 'with-skill', 'with-optimized-skill'];

export const BENCH_DEFAULTS = {
  minRunsPerCondition: 3,
  minTasks: 2,
  minCompletionGain: 0.1,
  maxTokenOverhead: 0.5,
};

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const stdev = (xs) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};
const round = (n) => (n === null || n === undefined ? null : Number(n.toFixed(3)));

/**
 * Validates a benchmark suite. Suites are repeatable: fixed tasks with
 * machine-checkable expectations, run several times per condition.
 */
export function validateSuite(suite) {
  const problems = [];
  if (!suite?.id) problems.push('suite needs an id');
  if (!Array.isArray(suite?.tasks) || suite.tasks.length < BENCH_DEFAULTS.minTasks) problems.push(`suite needs at least ${BENCH_DEFAULTS.minTasks} tasks`);
  for (const t of suite?.tasks || []) {
    if (!t.id || !t.prompt) problems.push(`task ${t.id || '?'} needs id and prompt`);
    if (!t.checks?.length) problems.push(`task ${t.id}: needs at least one check`);
    for (const c of t.checks || []) {
      if (!['file-exists', 'file-contains', 'command-succeeds', 'manual'].includes(c.type)) problems.push(`task ${t.id}: unknown check type ${c.type}`);
    }
  }
  for (const c of suite?.conditions || []) if (!CONDITIONS.includes(c)) problems.push(`unknown condition ${c}`);
  return problems;
}

function runChecks(task, workdir, runCommand) {
  const results = [];
  for (const c of task.checks) {
    if (c.type === 'file-exists') results.push(fs.existsSync(path.join(workdir, c.path)));
    else if (c.type === 'file-contains') {
      const f = path.join(workdir, c.path);
      results.push(fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes(c.text));
    } else if (c.type === 'command-succeeds') results.push(runCommand ? runCommand(c.command, workdir) === 0 : false);
    else results.push(null);
  }
  const auto = results.filter((r) => r !== null);
  return { checksPassed: auto.length ? auto.every(Boolean) : null, manual: results.includes(null) };
}

/**
 * Skill benchmarking. Runs are produced by an injected `runner`, so this
 * module never calls a model itself. Without a runner it can still score
 * imported run records. A/B design follows OpenJarvis's condition × seed ×
 * task sweep, reduced to with/without skill by default.
 */
export class SkillBenchmark {
  constructor({ root, config = {} }) {
    this.root = root;
    this.config = { ...BENCH_DEFAULTS, ...config };
    this.dir = path.join(statePaths(root).base, 'benchmarks');
  }

  loadSuite(file) {
    const suite = readJson(path.resolve(file), null);
    const problems = validateSuite(suite);
    if (problems.length) throw new Error(`Invalid benchmark suite: ${problems.join('; ')}`);
    return suite;
  }

  /**
   * runner({ task, condition, repetition, skill, workdir }) must return
   * { tokens, toolCalls, durationMs, quality?, model?, error? , conflicts? }.
   * Checks are evaluated here so the runner cannot mark its own work correct.
   */
  async run(suite, { runner, skill, conditions = ['without-skill', 'with-skill'], repetitions = 3, runCommand, workRoot } = {}) {
    if (!runner) throw new Error('A runner is required to execute a live benchmark; import recorded runs instead.');
    if (repetitions < this.config.minRunsPerCondition) throw new Error(`Use at least ${this.config.minRunsPerCondition} repetitions`);
    fs.mkdirSync(statePaths(this.root).base, { recursive: true });
    const base = workRoot || fs.mkdtempSync(path.join(statePaths(this.root).base, 'bench-'));
    const runs = [];
    for (const condition of conditions) {
      for (let rep = 1; rep <= repetitions; rep++) {
        for (const task of suite.tasks) {
          const workdir = path.join(base, condition, String(rep), task.id);
          fs.mkdirSync(workdir, { recursive: true });
          const started = Date.now();
          let r;
          try {
            r = await runner({ task, condition, repetition: rep, skill: condition === 'without-skill' ? null : skill, workdir });
          } catch (err) {
            r = { error: String(err.message || err) };
          }
          r ||= { error: 'runner returned no result' };
          let checks;
          try {
            checks = runChecks(task, workdir, runCommand);
          } catch (err) {
            checks = { checksPassed: null, manual: false };
            r = { ...r, error: r.error || `check failed to run: ${err.message || err}` };
          }
          runs.push({
            task: task.id,
            condition,
            repetition: rep,
            model: r.model || null,
            completed: !r.error && checks.checksPassed === true,
            checksPassed: checks.checksPassed,
            quality: r.quality ?? null,
            tokens: r.tokens ?? null,
            toolCalls: r.toolCalls ?? null,
            unnecessaryToolCalls: r.unnecessaryToolCalls ?? null,
            durationMs: r.durationMs ?? Date.now() - started,
            conflicts: r.conflicts || [],
            error: r.error || null,
          });
        }
      }
    }
    const result = { suite: suite.id, skill: skill || null, at: new Date().toISOString(), runs, ...this.analyse(runs) };
    fs.mkdirSync(this.dir, { recursive: true });
    writeJson(path.join(this.dir, `${suite.id}-${skill || 'none'}-${Date.now()}.json`), result);
    return result;
  }

  /** Scores imported run records with the same analysis as live runs. */
  analyseRuns(runs, meta = {}) {
    return { ...meta, runs, ...this.analyse(runs) };
  }

  analyse(runs) {
    const conditions = {};
    for (const condition of [...new Set(runs.map((r) => r.condition))]) {
      const rs = runs.filter((r) => r.condition === condition);
      const byRep = [...new Set(rs.map((r) => r.repetition))].map((rep) => {
        const rr = rs.filter((r) => r.repetition === rep);
        return rr.filter((r) => r.completed).length / rr.length;
      });
      const nums = (k) => rs.map((r) => r[k]).filter((v) => typeof v === 'number');
      conditions[condition] = {
        runs: rs.length,
        tasks: new Set(rs.map((r) => r.task)).size,
        repetitions: byRep.length,
        completionRate: round(mean(byRep)),
        completionStdev: round(stdev(byRep)),
        testSuccessRate: round(mean(rs.map((r) => (r.checksPassed === null ? null : Number(r.checksPassed))).filter((v) => v !== null))),
        quality: round(mean(nums('quality'))),
        relevance: round(mean(rs.map((r) => (r.relevant === undefined || r.relevant === null ? null : Number(r.relevant))).filter((v) => v !== null))),
        tokens: round(mean(nums('tokens'))),
        toolCalls: round(mean(nums('toolCalls'))),
        unnecessaryToolCalls: round(mean(nums('unnecessaryToolCalls'))),
        durationMs: round(mean(nums('durationMs'))),
        models: [...new Set(rs.map((r) => r.model).filter(Boolean))],
        conflicts: [...new Set(rs.flatMap((r) => r.conflicts || []))],
      };
    }
    return { conditions, comparison: this.compare(conditions) };
  }

  compareSkills(runs, skillA, skillB) {
    const left = runs.filter((r) => r.condition === skillA || r.skill === skillA);
    const right = runs.filter((r) => r.condition === skillB || r.skill === skillB);
    const conditions = this.analyse([...left.map((r) => ({ ...r, condition: skillA })), ...right.map((r) => ({ ...r, condition: skillB }))]).conditions;
    const a = conditions[skillA];
    const b = conditions[skillB];
    if (!a || !b) return { verdict: 'inconclusive', reason: 'Need runs for both skills.', conditions };
    if (a.repetitions < this.config.minRunsPerCondition || b.repetitions < this.config.minRunsPerCondition || a.tasks < this.config.minTasks || b.tasks < this.config.minTasks) {
      return { verdict: 'inconclusive', reason: `Need at least ${this.config.minRunsPerCondition} repetitions over ${this.config.minTasks} tasks per skill; one success is not evidence.`, conditions };
    }
    const completionDelta = round(b.completionRate - a.completionRate);
    const noise = Math.max(a.completionStdev, b.completionStdev);
    let verdict = 'neutral';
    if (completionDelta >= this.config.minCompletionGain && completionDelta > noise) verdict = skillB;
    else if (completionDelta <= -this.config.minCompletionGain && Math.abs(completionDelta) > noise) verdict = skillA;
    return { verdict, completionDelta, noise: round(noise), conditions, skills: [skillA, skillB] };
  }

  compare(conditions) {
    const a = conditions['without-skill'];
    const b = conditions['with-skill'];
    if (!a || !b) return { verdict: 'inconclusive', reason: 'Need both without-skill and with-skill runs.' };
    const cfg = this.config;
    if (a.repetitions < cfg.minRunsPerCondition || b.repetitions < cfg.minRunsPerCondition || a.tasks < cfg.minTasks || b.tasks < cfg.minTasks) {
      return { verdict: 'inconclusive', reason: `Need at least ${cfg.minRunsPerCondition} repetitions over ${cfg.minTasks} tasks per condition; one success is not evidence.` };
    }
    const completionDelta = round(b.completionRate - a.completionRate);
    const tokenOverhead = a.tokens ? round((b.tokens - a.tokens) / a.tokens) : null;
    const noise = Math.max(a.completionStdev, b.completionStdev);
    let verdict;
    if (completionDelta <= -cfg.minCompletionGain || (b.quality !== null && a.quality !== null && b.quality < a.quality - 0.1)) verdict = 'worse';
    else if (completionDelta >= cfg.minCompletionGain && completionDelta > noise) verdict = 'better';
    else if (tokenOverhead !== null && tokenOverhead > cfg.maxTokenOverhead) verdict = 'no-benefit-costly';
    else verdict = 'neutral';
    const perModel = {};
    return { verdict, completionDelta, tokenOverhead, noise: round(noise), perModel, conflicts: [...new Set([...a.conflicts, ...b.conflicts])] };
  }

  /** Latest comparison per skill, used by the health report. */
  latestBySkill() {
    if (!fs.existsSync(this.dir)) return {};
    const out = {};
    const results = fs
      .readdirSync(this.dir)
      .filter((n) => n.endsWith('.json'))
      .map((f) => readJson(path.join(this.dir, f), null))
      .sort((a, b) => String(a?.at || '').localeCompare(String(b?.at || '')));
    for (const r of results) {
      if (r?.skill) out[r.skill] = { verdict: r.comparison?.verdict, at: r.at, conflicts: r.comparison?.conflicts || [] };
    }
    return out;
  }
}
