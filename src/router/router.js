import { DEFAULT_ALLOWED_TRUST } from '../core/schema.js';
import { detectProject } from '../core/project.js';
import { estimateTokens } from '../core/tokens.js';
import { evaluateSkill } from '../evaluator/evaluator.js';
import { extractCapabilities, isTrivialTask, loadTaxonomy, phaseIndex } from './capabilities.js';

const BLOCKED_TRUST = new Set(['untrusted']);

export class SkillRouter {
  constructor({ registry, discovery, feedback, taxonomy = loadTaxonomy() }) {
    this.registry = registry;
    this.discovery = discovery;
    this.feedback = feedback;
    this.taxonomy = taxonomy;
  }

  /**
   * Decides which installed skills (if any) a task needs. External and
   * generated skills are only ever returned as suggestions; selecting a skill
   * here never installs or executes anything.
   */
  async route(task, opts = {}) {
    const {
      projectDir = process.cwd(),
      project = detectProject(projectDir),
      platform = 'opencode',
      userSelected = [],
      disabled = [],
      allowTrust = DEFAULT_ALLOWED_TRUST,
      includeExperimental = false,
      external = 'auto',
      maxSkills = 4,
      budgetTokens = 12000,
      minScore = 0.45,
      requiredCapabilities,
      load = false,
    } = opts;

    const ledger = this.registry.ledger;
    const ledgerStart = ledger.entries.length;
    const disabledSet = new Set(disabled);
    const allowed = new Set(allowTrust);
    if (includeExperimental) allowed.add('experimental');

    const result = {
      task,
      decision: 'none',
      reason: '',
      capabilities: [],
      selected: [],
      dependencies: [],
      conflicts: [],
      rejected: [],
      uncovered: [],
      suggestions: { external: [], generate: null },
      plan: { mode: 'none', steps: [] },
      project: project.traits,
    };

    const finish = () => {
      const entries = ledger.entries.slice(ledgerStart);
      const sum = (lvl) => entries.filter((e) => e.level.startsWith(lvl)).reduce((s, e) => s + e.tokens, 0);
      result.tokens = {
        discovery: sum('L0'),
        selection: sum('L1'),
        loaded: sum('L2'),
        estimatedExecution: result.selected.reduce((s, x) => s + (x.tokens || 0), 0),
      };
      result.tokens.routerOverhead = result.tokens.discovery + result.tokens.selection + estimateTokens(result.capabilities);
      return result;
    };

    if (!userSelected.length && isTrivialTask(task, this.taxonomy)) {
      result.reason = 'Trivial task; base agent capabilities are sufficient.';
      return finish();
    }

    const extracted = requiredCapabilities
      ? requiredCapabilities.map((id) => ({ id, ...this.taxonomy.byId[id], score: 2, evidence: ['explicit'] }))
      : extractCapabilities(task, this.taxonomy);
    result.capabilities = extracted.map(({ id, score, evidence }) => ({ id, score, evidence }));
    const required = extracted.filter((c) => !this.taxonomy.byId[c.id]?.generic).map((c) => c.id);

    // User-selected skills are honoured even if experimental, but never if
    // quarantined or explicitly disabled.
    const forced = [];
    for (const id of userSelected) {
      const meta = this.registry.get(id);
      if (!meta) result.rejected.push({ id, reason: 'user-selected skill is not installed' });
      else if (disabledSet.has(id)) result.rejected.push({ id, reason: 'explicitly disabled' });
      else if (BLOCKED_TRUST.has(meta.trust)) result.rejected.push({ id, reason: `trust status "${meta.trust}" cannot be executed` });
      else forced.push(meta);
    }

    if (!required.length && !forced.length) {
      result.reason = extracted.length
        ? 'Only generic coding capabilities detected; no specialised skill needed.'
        : 'No skill-relevant capability detected in the task.';
      return finish();
    }

    // Level 0: shortlist from metadata only.
    const installedIds = new Set(this.registry.all().map((s) => s.id));
    const search = await this.discovery.search(task, { tiers: ['installed'], limit: 15, capabilities: required, external: 'never', exhaustive: true });
    const hits = new Map(search.results.map((r) => [r.id, r]));
    const pool = this.registry
      .all()
      .filter((s) => allowed.has(s.trust) && !disabledSet.has(s.id))
      .filter((s) => s.capabilities.some((c) => required.includes(c)) || (hits.get(s.id)?.coverage ?? 0) >= 0.5);
    this.registry.level0(pool);
    for (const s of this.registry.all()) if (disabledSet.has(s.id) && s.capabilities.some((c) => required.includes(c))) result.rejected.push({ id: s.id, reason: 'explicitly disabled' });

    const evaluations = new Map();
    for (const s of pool) {
      const ev = evaluateSkill(s, {
        requiredCaps: required,
        project,
        platform,
        installedIds,
        hit: hits.get(s.id),
        feedback: this.feedback?.forSkill(s.id),
      });
      evaluations.set(s.id, ev);
      if (ev.verdict === 'rejected' || ev.score < minScore || !ev.covers.length) {
        result.rejected.push({ id: s.id, reason: ev.covers.length ? `score ${ev.score} (${ev.verdict})${ev.flags.length ? `; ${ev.flags.join(', ')}` : ''}` : 'covers no required capability' });
      }
    }
    const viable = pool.filter((s) => {
      const ev = evaluations.get(s.id);
      return ev.verdict !== 'rejected' && ev.score >= minScore && ev.covers.length;
    });

    // Level 1: summaries only for the top candidates per required capability.
    const shortlist = new Set();
    for (const cap of required) {
      viable
        .filter((s) => evaluations.get(s.id).covers.includes(cap))
        .sort((a, b) => evaluations.get(b.id).score - evaluations.get(a.id).score)
        .slice(0, 2)
        .forEach((s) => shortlist.add(s.id));
    }
    const summaries = new Map([...shortlist].map((id) => [id, this.registry.summary(id)]));

    // Greedy weighted set cover: fewest, cheapest, best-scoring skills that
    // cover every required capability.
    const chosen = [...forced];
    const covered = new Set(forced.flatMap((s) => s.capabilities.filter((c) => required.includes(c))));
    let budget = budgetTokens - forced.reduce((s, m) => s + m.contextTokens.full, 0);
    while (chosen.length < maxSkills) {
      let best = null;
      for (const id of shortlist) {
        if (chosen.some((c) => c.id === id)) continue;
        const meta = this.registry.get(id);
        const ev = evaluations.get(id);
        const gain = ev.covers.filter((c) => !covered.has(c)).length;
        if (!gain || meta.contextTokens.full > budget) continue;
        const value = (gain * ev.score) / (1 + meta.contextTokens.full / 4000);
        if (!best || value > best.value) best = { meta, value };
      }
      if (!best) break;
      chosen.push(best.meta);
      evaluations.get(best.meta.id).covers.forEach((c) => covered.add(c));
      budget -= best.meta.contextTokens.full;
    }

    // Declared conflicts: a user-selected skill always wins; otherwise the
    // lower-scoring skill is dropped.
    const snapshot = [...chosen];
    for (let i = 0; i < snapshot.length; i++) {
      for (let j = i + 1; j < snapshot.length; j++) {
        const [a, b] = [snapshot[i], snapshot[j]];
        if (!chosen.includes(a) || !chosen.includes(b)) continue;
        if (!(a.conflicts || []).includes(b.id) && !(b.conflicts || []).includes(a.id)) continue;
        if (forced.includes(a) && forced.includes(b)) {
          result.conflicts.push({ between: [a.id, b.id], resolution: 'both user-selected; kept, review instructions manually' });
          continue;
        }
        const loser = forced.includes(a) ? b : forced.includes(b) ? a : (evaluations.get(a.id)?.score ?? 0) >= (evaluations.get(b.id)?.score ?? 0) ? b : a;
        chosen.splice(chosen.indexOf(loser), 1);
        result.conflicts.push({ between: [a.id, b.id], resolution: `dropped ${loser.id}` });
      }
    }

    // Dependencies are resolved after selection so they never count as coverage.
    const depOrder = [];
    const missing = [];
    const visit = (meta, stack = []) => {
      for (const dep of meta.dependencies || []) {
        if (stack.includes(dep)) {
          result.conflicts.push({ between: [meta.id, dep], resolution: 'dependency cycle; dependency skipped' });
          continue;
        }
        const d = this.registry.get(dep);
        if (!d || !allowed.has(d.trust) || disabledSet.has(dep)) {
          missing.push({ skill: meta.id, dependency: dep, reason: !d ? 'not installed' : disabledSet.has(dep) ? 'disabled' : `trust ${d.trust}` });
          continue;
        }
        if (chosen.includes(d) || depOrder.includes(d)) continue;
        visit(d, [...stack, meta.id]);
        depOrder.push(d);
      }
    };
    chosen.forEach((m) => visit(m));
    result.dependencies = [...depOrder.map((d) => ({ id: d.id, requiredBy: chosen.filter((c) => c.dependencies.includes(d.id)).map((c) => c.id) })), ...missing.map((m) => ({ ...m, missing: true }))];

    const finalSet = [...depOrder, ...chosen];
    result.selected = finalSet.map((meta) => {
      const ev = evaluations.get(meta.id);
      return {
        id: meta.id,
        reason: forced.includes(meta) ? 'user-selected' : depOrder.includes(meta) ? 'dependency' : `covers ${ev.covers.join(', ')}`,
        covers: ev?.covers || [],
        score: ev?.score ?? null,
        tokens: meta.contextTokens.full,
        trust: meta.trust,
        summary: summaries.get(meta.id)?.summary,
      };
    });
    result.uncovered = required.filter((c) => !covered.has(c));
    result.decision = result.selected.length ? 'skills' : 'none';
    result.reason = result.selected.length
      ? `Selected ${result.selected.length} skill(s) covering ${[...covered].join(', ')}.`
      : 'No installed skill passed evaluation for the required capabilities.';

    if (result.uncovered.length) await this.suggest(result, task, external);

    result.plan = this.plan(finalSet, evaluations, depOrder);
    if (load) result.loaded = finalSet.map((m) => this.registry.loadFull(m.id));
    return finish();
  }

  async suggest(result, task, external) {
    if (external === 'never') return;
    const query = `${task} ${result.uncovered.join(' ')}`;
    const found = await this.discovery.search(query, {
      tiers: ['local', 'catalog', 'skills.sh'],
      limit: 5,
      capabilities: result.uncovered,
      external,
    });
    result.suggestions.external = found.results
      .filter((r) => !r.capabilities?.length || r.capabilities.some((c) => result.uncovered.includes(c)) || r.tier === 'skills.sh')
      .map((r) => ({ id: r.id, name: r.name, tier: r.tier, description: r.description?.slice(0, 200), source: r.source, action: 'evaluate-then-install (requires approval)' }));
    if (!result.suggestions.external.length) {
      result.suggestions.generate = {
        capabilities: result.uncovered,
        action: 'No existing skill found. Generate one only if this capability will recur; otherwise proceed without a skill.',
      };
    }
  }

  plan(skills, evaluations, deps) {
    if (!skills.length) return { mode: 'none', steps: [] };
    const phaseOf = (m) => {
      if (deps.includes(m)) return -1;
      const caps = evaluations.get(m.id)?.covers?.length ? evaluations.get(m.id).covers : m.capabilities;
      return Math.min(...caps.map((c) => phaseIndex(c, this.taxonomy)));
    };
    const groups = new Map();
    for (const m of skills) {
      const p = phaseOf(m);
      if (!groups.has(p)) groups.set(p, []);
      groups.get(p).push(m.id);
    }
    const steps = [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([p, ids]) => ({ phase: p < 0 ? 'prerequisite' : this.taxonomy.phases[p] || 'other', skills: ids, parallel: ids.length > 1 }));
    const mode = skills.length === 1 ? 'single' : steps.length === 1 ? 'parallel' : steps.some((s) => s.parallel) ? 'hybrid' : 'sequential';
    return { mode, steps };
  }
}
