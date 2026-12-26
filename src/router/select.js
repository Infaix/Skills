import { jaccard } from '../core/text.js';
import { phaseIndex } from './capabilities.js';

// The pure part of routing: given evaluated candidates, decide which to keep.

/** Forced skills first, then the best coverage per token until the budget or maxSkills is reached. */
export function chooseWithinBudget({ forced, shortlist, evaluations, get, required, userSelected = [], maxSkills, budgetTokens }) {
  const chosen = [];
  const covered = new Set();
  const dropped = [];
  let budget = budgetTokens;
  const over = (id, tokens) => {
    if (!dropped.some((d) => d.id === id)) dropped.push({ id, reason: `needs ~${tokens} tokens, ${Math.max(0, budget)} remain` });
  };
  for (const meta of forced) {
    if (!userSelected.includes(meta.id) && meta.contextTokens.full > budget) {
      over(meta.id, meta.contextTokens.full);
      continue;
    }
    chosen.push(meta);
    meta.capabilities.filter((c) => required.includes(c)).forEach((c) => covered.add(c));
    budget -= meta.contextTokens.full;
  }
  while (chosen.length < maxSkills) {
    let best = null;
    for (const id of shortlist) {
      if (chosen.some((c) => c.id === id)) continue;
      const meta = get(id);
      const ev = evaluations.get(id);
      const gain = ev.covers.filter((c) => !covered.has(c)).length;
      if (!gain) continue;
      if (meta.contextTokens.full > budget) {
        over(id, meta.contextTokens.full);
        continue;
      }
      const overlapPenalty = chosen.some((c) => jaccard(c.capabilities || [], meta.capabilities || []) >= 0.8) ? 0.5 : 1;
      const value = ((gain * ev.score) / (1 + meta.contextTokens.full / 4000)) * overlapPenalty;
      if (!best || value > best.value) best = { meta, value };
    }
    if (!best) break;
    chosen.push(best.meta);
    evaluations.get(best.meta.id).covers.forEach((c) => covered.add(c));
    budget -= best.meta.contextTokens.full;
  }
  return { chosen, covered, dropped };
}

/** Drops duplicated and conflicting skills from `chosen`. Forced skills are never dropped for duplication. */
export function resolveConflicts({ chosen, forced, evaluations }) {
  const kept = [...chosen];
  const conflicts = [];
  const rejected = [];
  const score = (m) => evaluations.get(m.id)?.score ?? 0;
  const covers = (m) => evaluations.get(m.id)?.covers || [];
  for (let i = 0; i < chosen.length; i++) {
    for (let j = i + 1; j < chosen.length; j++) {
      const [a, b] = [chosen[i], chosen[j]];
      if (!kept.includes(a) || !kept.includes(b)) continue;
      const duplicate = jaccard(a.capabilities || [], b.capabilities || []) >= 0.85 && covers(a).every((c) => covers(b).includes(c) || covers(a).includes(c));
      if (duplicate && !forced.includes(a) && !forced.includes(b)) {
        const loser = score(a) >= score(b) ? b : a;
        const winner = loser === a ? b : a;
        if (covers(loser).every((c) => covers(winner).includes(c))) {
          kept.splice(kept.indexOf(loser), 1);
          rejected.push({ id: loser.id, reason: `overlapping instructions with ${winner.id}` });
        }
      }
      if (!(a.conflicts || []).includes(b.id) && !(b.conflicts || []).includes(a.id)) continue;
      if (forced.includes(a) && forced.includes(b)) {
        conflicts.push({ between: [a.id, b.id], resolution: 'both user-selected; kept, review instructions manually' });
        continue;
      }
      const loser = forced.includes(a) ? b : forced.includes(b) ? a : score(a) >= score(b) ? b : a;
      if (kept.includes(loser)) kept.splice(kept.indexOf(loser), 1);
      conflicts.push({ between: [a.id, b.id], resolution: `dropped ${loser.id}` });
    }
  }
  return { chosen: kept, conflicts, rejected };
}

/** Depth-first dependency order, with missing, untrusted and cyclic dependencies reported. */
export function resolveDependencies({ chosen, get, allowed, disabled }) {
  const order = [];
  const missing = [];
  const conflicts = [];
  const sorted = [];
  const visit = (meta, stack = []) => {
    for (const dep of meta.dependencies || []) {
      if (stack.includes(dep)) {
        conflicts.push({ between: [meta.id, dep], resolution: 'dependency cycle; dependency skipped' });
        continue;
      }
      const d = get(dep);
      if (!d || !allowed.has(d.trust) || disabled.has(dep)) {
        missing.push({ skill: meta.id, dependency: dep, reason: !d ? 'not installed' : disabled.has(dep) ? 'disabled' : `trust ${d.trust}` });
        continue;
      }
      if (sorted.includes(d)) continue;
      visit(d, [...stack, meta.id]);
      if (!chosen.includes(d) && !order.includes(d)) order.push(d);
    }
    if (!sorted.includes(meta)) sorted.push(meta);
  };
  chosen.forEach((m) => visit(m));
  return { order, sorted, missing, conflicts };
}

/** Groups the selected skills into ordered phases. */
export function buildPlan(skills, evaluations, deps, taxonomy) {
  if (!skills.length) return { mode: 'none', steps: [] };
  const phaseOf = (m) => {
    if (deps.includes(m)) return -1;
    const caps = evaluations.get(m.id)?.covers?.length ? evaluations.get(m.id).covers : m.capabilities;
    return Math.min(...caps.map((c) => phaseIndex(c, taxonomy)));
  };
  const groups = new Map();
  for (const m of skills) {
    const p = phaseOf(m);
    if (!groups.has(p)) groups.set(p, []);
    groups.get(p).push(m.id);
  }
  const steps = [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([p, ids]) => ({ phase: p < 0 ? 'prerequisite' : taxonomy.phases[p] || 'other', skills: ids, parallel: ids.length > 1 }));
  const mode = skills.length === 1 ? 'single' : steps.length === 1 ? 'parallel' : steps.some((s) => s.parallel) ? 'hybrid' : 'sequential';
  return { mode, steps };
}
