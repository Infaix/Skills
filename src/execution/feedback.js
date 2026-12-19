import fs from 'node:fs';
import path from 'node:path';
import { statePaths } from '../core/paths.js';

const REVIEW_MIN_RUNS = 5;
const REVIEW_SUCCESS_THRESHOLD = 0.5;

/**
 * Skill Execution Evaluator. Records post-execution outcomes and aggregates them
 * into routing priors. It never edits skills: repeated poor results only flag a
 * skill for human review.
 */
export class FeedbackStore {
  constructor({ root }) {
    this.file = statePaths(root).feedback;
    this._stats = null;
  }

  record(outcome) {
    const entry = {
      at: new Date().toISOString(),
      task: String(outcome.task || '').slice(0, 300),
      skills: outcome.skills || [],
      useful: outcome.useful ?? null,
      followed: outcome.followed ?? null,
      succeeded: Boolean(outcome.succeeded),
      testsPassed: outcome.testsPassed ?? null,
      unnecessaryContext: outcome.unnecessaryContext || [],
      conflicts: outcome.conflicts || [],
      betterAlternative: outcome.betterAlternative || null,
      tokens: outcome.tokens ?? null,
      toolSequence: Array.isArray(outcome.toolSequence) ? outcome.toolSequence.slice(0, 40).map(String) : undefined,
      notes: outcome.notes ? String(outcome.notes).slice(0, 500) : undefined,
    };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.appendFileSync(this.file, `${JSON.stringify(entry)}\n`);
    this._stats = null;
    return entry;
  }

  entries() {
    if (!fs.existsSync(this.file)) return [];
    return fs
      .readFileSync(this.file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  }

  stats() {
    if (this._stats) return this._stats;
    const per = {};
    for (const e of this.entries()) {
      for (const id of e.skills) {
        const s = (per[id] ||= { runs: 0, successes: 0, useful: 0, usefulVotes: 0, followed: 0, followedVotes: 0, conflicts: 0, unnecessary: 0, alternatives: {} });
        s.runs++;
        if (e.succeeded) s.successes++;
        if (e.useful !== null) {
          s.usefulVotes++;
          if (e.useful) s.useful++;
        }
        if (e.followed !== null) {
          s.followedVotes++;
          if (e.followed) s.followed++;
        }
        if (e.conflicts.length) s.conflicts++;
        if (e.unnecessaryContext.includes(id)) s.unnecessary++;
        if (e.betterAlternative) s.alternatives[e.betterAlternative] = (s.alternatives[e.betterAlternative] || 0) + 1;
      }
    }
    for (const s of Object.values(per)) {
      s.successRate = s.runs ? s.successes / s.runs : 0;
      s.usefulRate = s.usefulVotes ? s.useful / s.usefulVotes : null;
      s.needsReview = s.runs >= REVIEW_MIN_RUNS && (s.successRate < REVIEW_SUCCESS_THRESHOLD || s.unnecessary / s.runs > 0.5);
    }
    this._stats = per;
    return per;
  }

  forSkill(id) {
    return this.stats()[id];
  }

  reviewQueue() {
    return Object.entries(this.stats())
      .filter(([, s]) => s.needsReview)
      .map(([id, s]) => ({
        id,
        runs: s.runs,
        successRate: Number(s.successRate.toFixed(2)),
        unnecessaryRate: Number((s.unnecessary / s.runs).toFixed(2)),
        suggestedAlternatives: Object.entries(s.alternatives).sort((a, b) => b[1] - a[1]).map(([alt]) => alt),
      }));
  }
}
