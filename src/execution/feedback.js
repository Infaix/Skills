import fs from 'node:fs';
import path from 'node:path';
import { statePaths } from '../core/paths.js';

const REVIEW_MIN_RUNS = 5;
const REVIEW_SUCCESS_THRESHOLD = 0.5;

/** Tri-state: only an explicit true/false counts; anything else is unknown (null). */
export function outcomeValue(v) {
  if (v === true || v === 1 || v === 'true' || v === 'yes') return true;
  if (v === false || v === 0 || v === 'false' || v === 'no') return false;
  return null;
}

const strings = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : []).map(String);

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
      skills: strings(outcome.skills),
      useful: outcomeValue(outcome.useful),
      followed: outcomeValue(outcome.followed),
      succeeded: outcomeValue(outcome.succeeded),
      testsPassed: outcomeValue(outcome.testsPassed),
      unnecessaryContext: strings(outcome.unnecessaryContext),
      conflicts: strings(outcome.conflicts),
      betterAlternative: outcome.betterAlternative || null,
      tokens: outcome.tokens ?? null,
      toolSequence: Array.isArray(outcome.toolSequence) ? outcome.toolSequence.slice(0, 40).map(String) : undefined,
      notes: outcome.notes ? String(outcome.notes).slice(0, 500) : undefined,
      session: outcome.session ? String(outcome.session).slice(0, 100) : undefined,
    };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    // A torn last line (crash mid-append) must not swallow this entry too.
    fs.appendFileSync(this.file, `${endsMidLine(this.file) ? '\n' : ''}${JSON.stringify(entry)}\n`);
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
      .filter((e) => e && typeof e === 'object');
  }

  stats() {
    if (this._stats) return this._stats;
    const per = Object.create(null);
    for (const e of this.entries()) {
      for (const id of strings(e.skills)) {
        const s = (per[id] ||= { runs: 0, unknown: 0, successes: 0, useful: 0, usefulVotes: 0, followed: 0, followedVotes: 0, conflicts: 0, unnecessary: 0, alternatives: Object.create(null) });
        // Unknown outcomes are kept for the record but never influence ranking or review.
        if (typeof e.succeeded !== 'boolean') {
          s.unknown++;
          continue;
        }
        s.runs++;
        if (e.succeeded) s.successes++;
        if (typeof e.useful === 'boolean') {
          s.usefulVotes++;
          if (e.useful) s.useful++;
        }
        if (typeof e.followed === 'boolean') {
          s.followedVotes++;
          if (e.followed) s.followed++;
        }
        if (strings(e.conflicts).length) s.conflicts++;
        if (strings(e.unnecessaryContext).includes(id)) s.unnecessary++;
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

function endsMidLine(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return false;
  }
  try {
    const { size } = fs.fstatSync(fd);
    if (!size) return false;
    const last = Buffer.alloc(1);
    fs.readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 10;
  } finally {
    fs.closeSync(fd);
  }
}
