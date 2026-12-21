import { jaccard } from '../core/text.js';

export const HEALTH_DEFAULTS = {
  minRuns: 5,
  effectiveSuccess: 0.8,
  poorSuccess: 0.5,
  unusedShare: 0.5,
  redundantOverlap: 0.8,
  expensiveTokens: 2500,
  staleDays: 540,
};

const DAY = 24 * 60 * 60 * 1000;
const TRUST_RANK = { trusted: 3, approved: 2, 'approved-modified': 2, experimental: 1 };

function preferred(a, aStats, b, bStats) {
  const trust = (TRUST_RANK[a.trust] || 0) - (TRUST_RANK[b.trust] || 0);
  if (trust) return trust > 0;
  const success = (aStats?.successRate ?? 0) - (bStats?.successRate ?? 0);
  if (success) return success > 0;
  const tokens = (a.contextTokens?.full ?? Infinity) - (b.contextTokens?.full ?? Infinity);
  if (tokens) return tokens < 0;
  return a.id < b.id;
}

/**
 * Classifies installed skills from metadata and aggregated execution
 * statistics only. It never reads SKILL.md bodies and never edits skills;
 * the result is a report a human or the router can act on.
 *
 * Labels: effective, redundant, outdated, expensive, incompatible,
 * needs-improvement, unproven.
 */
const declaredTriggers = (skill) => (skill.useWhen || []).filter((t) => t !== skill.description);

export class SkillHealth {
  constructor({ registry, feedback, benchmark, config = {} }) {
    this.registry = registry;
    this.feedback = feedback;
    this.benchmark = benchmark;
    this.config = { ...HEALTH_DEFAULTS, ...config };
  }

  report({ projectTraits } = {}) {
    const cfg = this.config;
    const skills = this.registry.all().filter((s) => s.collection !== 'quarantine');
    const stats = this.feedback.stats();
    const bench = this.benchmark ? this.benchmark.latestBySkill() : {};
    const out = [];

    for (const s of skills) {
      const st = stats[s.id];
      const labels = [];
      const reasons = [];

      if (st && st.runs >= cfg.minRuns) {
        if (st.successRate >= cfg.effectiveSuccess && (st.usefulRate === null || st.usefulRate >= 0.7)) {
          labels.push('effective');
        }
        if (st.successRate < cfg.poorSuccess || st.unnecessary / st.runs > cfg.unusedShare || (st.usefulRate !== null && st.usefulRate < 0.5)) {
          labels.push('needs-improvement');
          reasons.push(`${st.runs} runs, ${Math.round(st.successRate * 100)}% success, unnecessary in ${st.unnecessary}`);
        }
      }

      // A skill is redundant only relative to a better-established one, so
      // the preferred skill of an overlapping pair is never flagged.
      const redundantWith = skills.find(
        (o) =>
          o.id !== s.id &&
          s.capabilities?.length &&
          jaccard(s.capabilities, o.capabilities || []) >= cfg.redundantOverlap &&
          // Trigger phrases only separate two skills when both declare them; the indexer copies a
          // "Use when …" description into useWhen, and two different descriptions never overlap.
          (!declaredTriggers(s).length || !declaredTriggers(o).length || jaccard(declaredTriggers(s), declaredTriggers(o)) >= cfg.redundantOverlap) &&
          preferred(o, stats[o.id], s, st),
      );
      if (redundantWith) {
        labels.push('redundant');
        reasons.push(`capabilities overlap ${redundantWith.id}, which is preferred`);
      }

      const full = s.contextTokens?.full ?? 0;
      if (full > cfg.expensiveTokens) {
        labels.push('expensive');
        reasons.push(`~${full} tokens to load`);
      }

      const age = s.updatedAt ? (Date.now() - new Date(s.updatedAt).getTime()) / DAY : 0;
      const declining = st && st.runs >= cfg.minRuns && st.successRate < cfg.poorSuccess;
      if ((age > cfg.staleDays && (!st || st.runs < cfg.minRuns)) || (age > cfg.staleDays / 2 && declining)) {
        labels.push('outdated');
        reasons.push(`last updated ${Math.round(age)} days ago${declining ? ' and recent runs fail' : ''}`);
      }

      if (projectTraits && s.platforms?.length && !s.platforms.includes('generic') && !s.platforms.some((p) => projectTraits.includes(p))) {
        labels.push('incompatible');
        reasons.push(`platforms ${s.platforms.join(', ')} not in project`);
      }

      const b = bench[s.id];
      if (b && b.verdict === 'worse') {
        if (!labels.includes('needs-improvement')) labels.push('needs-improvement');
        reasons.push('benchmark: worse than running without the skill');
      }
      if (b && b.conflicts?.length) reasons.push(`benchmark conflicts: ${b.conflicts.join(', ')}`);

      if (!labels.length) labels.push(st && st.runs >= cfg.minRuns ? 'neutral' : 'unproven');
      out.push({ id: s.id, collection: s.collection, labels, reasons, runs: st?.runs ?? 0, tokens: full, benchmark: b?.verdict ?? null });
    }

    const summary = {};
    for (const r of out) for (const l of r.labels) summary[l] = (summary[l] || 0) + 1;
    return { skills: out, summary };
  }

  /** Skills the router should treat cautiously: poor performers get a score penalty via feedback already; this lists hard exclusions. */
  exclusions(opts) {
    return this.report(opts)
      .skills.filter((r) => r.labels.includes('incompatible'))
      .map((r) => r.id);
  }
}
