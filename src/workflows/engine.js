import fs from 'node:fs';
import path from 'node:path';
import { readJson } from '../core/paths.js';
import { extractCapabilities, isTrivialTask, loadTaxonomy } from '../router/capabilities.js';

// Keyword must start a word: "test" matches "tests", "fix" does not match "prefix".
function startsWord(text, word) {
  return new RegExp(`(?<![a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(text);
}

function stageApplies(stage, task, taskCaps) {
  if (!stage.when) return true;
  const text = String(task || '').toLowerCase();
  if (stage.when.keywords?.length && !stage.when.keywords.some((k) => startsWord(text, String(k).toLowerCase()))) return false;
  if (stage.when.capabilities?.length && !stage.when.capabilities.some((c) => taskCaps.some((cap) => cap.id === c))) return false;
  return true;
}

export function listWorkflows(root) {
  const dir = path.join(root, 'workflows');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const w = readJson(path.join(dir, f), {});
      return { id: w.id, description: w.description, roles: Object.keys(w.roles || {}) };
    });
}

export function loadWorkflow(root, id) {
  const w = readJson(path.join(root, 'workflows', `${id}.json`), null);
  if (!w) throw new Error(`Unknown workflow "${id}"`);
  validateWorkflow(w);
  return w;
}

export function validateWorkflow(w) {
  const errors = [];
  if (!w.limits?.maxIterations) errors.push('limits.maxIterations is required: every workflow must terminate');
  for (const loop of w.loops || []) {
    if (!loop.maxIterations) errors.push(`loop "${loop.id}" needs maxIterations`);
    if (!loop.stopWhen) errors.push(`loop "${loop.id}" needs a stopWhen validation criterion`);
  }
  for (const stage of w.stages || []) {
    for (const role of stage.roles || []) if (!w.roles?.[role]) errors.push(`stage "${stage.id}" references unknown role "${role}"`);
  }
  if (errors.length) throw new Error(`Invalid workflow "${w.id}": ${errors.join('; ')}`);
  return true;
}

/**
 * Builds an execution plan where each role gets only the skills relevant to
 * its responsibilities: its own capabilities plus task capabilities in the
 * phases it owns.
 */
export function shouldRefuseSwarm(task, workflow) {
  if (workflow?.id === 'skill-resolve') return false;
  const multi = workflow?.mode === 'hybrid' || workflow?.mode === 'parallel' || (workflow?.stages || []).some((stage) => stage.parallel);
  if (!multi) return false;
  if (isTrivialTask(task)) return true;
  const caps = extractCapabilities(task);
  const words = String(task || '').trim().split(/\s+/).filter(Boolean).length;
  return words <= 8 && caps.length <= 1;
}

export function workflowGates(workflow) {
  if (workflow?.gates?.length) return workflow.gates;
  const gates = [];
  const parallel = (workflow?.stages || []).some((stage) => stage.parallel);
  const review = Object.values(workflow?.roles || {}).some((role) => (role.capabilities || []).includes('code-review') || /review/i.test(role.responsibility || ''));
  if (parallel) gates.push({ id: 'ownership', type: 'ownership', when: 'before-parallel' });
  if (review) gates.push({ id: 'review', type: 'review', when: 'before-merge', readOnly: true });
  if (parallel || review) gates.push({ id: 'merge', type: 'merge', when: 'after-review' });
  return gates;
}

export function ownershipConflicts(roles) {
  const ownership = new FileOwnership();
  const conflicts = [];
  for (const [name, role] of Object.entries(roles || {})) {
    if (role.readOnly || !(role.owns || []).length) continue;
    const claim = ownership.claim(name, role.owns);
    if (!claim.granted) conflicts.push(...claim.conflicts.map((c) => ({ ...c, role: name })));
  }
  return conflicts;
}

export async function planWorkflow(task, workflow, router, opts = {}) {
  if (!opts.forceSwarm && shouldRefuseSwarm(task, workflow)) {
    return {
      workflow: workflow.id,
      task,
      mode: 'single',
      refused: true,
      reason: 'A simple task stays single-agent; swarm coordination is not worth the cost.',
      stages: [],
      roles: {},
      loops: [],
      limits: workflow.limits,
      gates: [],
      totalSkillTokens: 0,
      safeguards: ['Simple tasks never produce a multi-agent plan.'],
    };
  }
  const taxonomy = loadTaxonomy();
  const taskCaps = extractCapabilities(task, taxonomy);
  const roles = {};
  let totalSkillTokens = 0;
  for (const [name, role] of Object.entries(workflow.roles)) {
    const fromTask = taskCaps.filter((c) => (role.taskPhases || []).includes(c.phase)).map((c) => c.id);
    const required = [...new Set([...(role.capabilities || []), ...fromTask])];
    const routed = await router.route(`${task} (${name})`, { ...opts, requiredCapabilities: required, maxSkills: role.maxSkills || 2, external: 'never' });
    const tokens = routed.selected.reduce((s, x) => s + x.tokens, 0);
    totalSkillTokens += tokens;
    roles[name] = {
      responsibility: role.responsibility,
      capabilities: required,
      skills: routed.selected.map((s) => s.id),
      uncovered: routed.uncovered,
      skillTokens: tokens,
      owns: role.owns || [],
      readOnly: Boolean(role.readOnly),
    };
  }
  const stages = (workflow.stages || []).filter((stage) => stageApplies(stage, task, taskCaps));
  const activeRoles = new Set(stages.flatMap((stage) => stage.roles || []));
  for (const name of Object.keys(roles)) {
    if (workflow.stages?.length && !activeRoles.has(name)) delete roles[name];
  }
  const conflicts = ownershipConflicts(roles);
  if (conflicts.length) {
    throw new Error(`Parallel roles claim overlapping paths: ${conflicts.map((c) => `${c.role} vs ${c.heldBy} on ${c.path}`).join('; ')}`);
  }
  return {
    workflow: workflow.id,
    task,
    mode: workflow.mode,
    stages,
    roles,
    loops: workflow.loops || [],
    limits: workflow.limits,
    gates: workflowGates(workflow),
    ownership: 'exclusive',
    totalSkillTokens,
    safeguards: [
      'Each role may only modify files it has claimed; readOnly roles never write.',
      `Global iteration cap: ${workflow.limits.maxIterations}; every loop has its own cap and stop criterion.`,
      'A loop stops early when the same failure repeats without progress.',
      'Parallel writers use isolated worktrees; merge waits for an independent review gate.',
    ],
  };
}

// Prevents two agents from editing the same files concurrently.
export class FileOwnership {
  constructor() {
    this.claims = new Map();
  }

  static overlaps(a, b) {
    const fold = process.platform === 'win32' || process.platform === 'darwin';
    const norm = (p) => (fold ? p.toLowerCase() : p).replace(/\\/g, '/').replace(/\/\*\*$|\/\*$/, '').replace(/\/$/, '');
    const x = norm(a);
    const y = norm(b);
    return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
  }

  claim(agent, paths) {
    const conflicts = [];
    for (const p of paths) {
      for (const [owner, owned] of this.claims) {
        if (owner === agent) continue;
        for (const q of owned) if (FileOwnership.overlaps(p, q)) conflicts.push({ path: p, heldBy: owner, claim: q });
      }
    }
    if (conflicts.length) return { granted: false, conflicts };
    this.claims.set(agent, [...(this.claims.get(agent) || []), ...paths]);
    return { granted: true };
  }

  release(agent) {
    this.claims.delete(agent);
  }

  canWrite(agent, file) {
    return (this.claims.get(agent) || []).some((p) => FileOwnership.overlaps(file, p));
  }
}

/**
 * Stopping logic for any iterative loop. Call next() after each iteration with
 * { passed, failureSignature, tokens }.
 */
export class LoopController {
  constructor({ maxIterations = 5, noProgressLimit = 2, budgetTokens = Infinity } = {}) {
    if (!Number.isFinite(maxIterations) || maxIterations < 1) throw new Error('maxIterations must be a positive finite number');
    if (!(noProgressLimit >= 1)) throw new Error('noProgressLimit must be at least 1');
    this.maxIterations = maxIterations;
    this.noProgressLimit = noProgressLimit;
    this.budgetTokens = budgetTokens;
    this.iteration = 0;
    this.tokens = 0;
    this.lastSignature = null;
    this.repeats = 0;
    this.history = [];
  }

  next({ passed = false, failureSignature = null, tokens = 0 } = {}) {
    this.iteration++;
    this.tokens += tokens;
    this.history.push({ iteration: this.iteration, passed, failureSignature });
    if (passed) return this.stop('validation passed', true);
    if (failureSignature && failureSignature === this.lastSignature) this.repeats++;
    else this.repeats = 0;
    this.lastSignature = failureSignature;
    if (this.repeats >= this.noProgressLimit) return this.stop(`no progress: "${failureSignature}" repeated ${this.repeats + 1} times`);
    if (this.iteration >= this.maxIterations) return this.stop(`iteration limit ${this.maxIterations} reached`);
    if (this.tokens >= this.budgetTokens) return this.stop(`token budget ${this.budgetTokens} exhausted`);
    return { continue: true, iteration: this.iteration };
  }

  stop(reason, success = false) {
    return { continue: false, success, reason, iteration: this.iteration };
  }
}
