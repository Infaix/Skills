// Gap-fill helpers for uncovered skill search. Discovery still never installs.
import fs from 'node:fs';
import path from 'node:path';
import { statePaths } from '../core/paths.js';
import { tokenize } from '../core/text.js';

export async function hydrateSkillsSh(discovery, results, { limit = 5 } = {}) {
  const hydrated = [];
  let resolved = 0;
  for (const result of results) {
    if (result.tier === 'skills.sh' && !result.description && resolved < limit) {
      try {
        const full = await discovery.skillsSh.resolve(result);
        hydrated.push({ ...result, ...full, tier: 'skills.sh' });
        resolved++;
        continue;
      } catch {
        // Keep the unresolved identifier; evaluation can still recommend inspect.
      }
    }
    hydrated.push(result);
  }
  return hydrated;
}

export async function githubSkillFallback(discovery, query, { limit = 3 } = {}) {
  const repos = await discovery.github.searchRepos(query, { limit, skillsOnly: false });
  const skills = [];
  for (const repo of repos.slice(0, limit)) {
    try {
      const harvested = await discovery.github.harvest(repo.source.repo, { ref: repo.source.ref });
      for (const skill of harvested.skills.slice(0, 3)) {
        skills.push({ ...skill, tier: 'github', kind: 'skill' });
      }
      if (!harvested.skills.length) skills.push({ ...repo, tier: 'github' });
    } catch {
      skills.push({ ...repo, tier: 'github' });
    }
  }
  return skills;
}

export function matchesNeed(candidate, query) {
  const terms = String(query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term.length >= 4);
  if (!terms.length) return true;
  const hay = ` ${`${candidate.id} ${candidate.name || ''} ${candidate.description || ''}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  return terms.some((term) => hay.includes(` ${term} `));
}

// Local record of tasks no skill matched, so repeated gaps can be turned into
// skills. It stays in the gitignored .infaix folder and is never sent anywhere.
// INFAIX_GAP_LOG=0 turns it off.
const GAP_TASK_CHARS = 200;
export const GAP_LOG_MAX_BYTES = 256 * 1024;

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g,
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g,
  /\b(?:gh[pousr]_|github_pat_|glpat-|xox[abprs]-)[A-Za-z0-9_-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /(?<=:\/\/)[^/\s:@]+:[^/\s@]+(?=@)/g,
  /(?<=(?:password|passwd|pwd|secret|token|api[_-]?key)\s*(?:[:=]|\bis\b)\s*)\S+/gi,
  /[\w.+-]+@[\w-]+\.[\w.-]+/g,
  /\b[A-Za-z0-9+/_-]{40,}={0,2}/g,
];

export function redactTask(task) {
  // Redact before truncating, so a cut cannot leave half a secret behind.
  const clean = SECRETS.reduce((text, re) => text.replace(re, '[redacted]'), String(task ?? ''));
  return clean.replace(/\s+/g, ' ').trim().slice(0, GAP_TASK_CHARS);
}

const gapFile = (root) => path.join(statePaths(root).base, 'gaps.jsonl');

/** Appends one unmatched task. Returns whether it was written; never throws. */
export function recordGap(root, task, { reason = 'no-match', env = process.env } = {}) {
  try {
    if (/^(0|off|false|no)$/i.test(env.INFAIX_GAP_LOG || '')) return false;
    const text = redactTask(task);
    if (!text) return false;
    const file = gapFile(root);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), reason, task: text })}\n`);
    if (fs.statSync(file).size > GAP_LOG_MAX_BYTES) {
      // Keep the newest half.
      const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${lines.slice(Math.ceil(lines.length / 2)).join('\n')}\n`);
      fs.renameSync(tmp, file);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Logs a finished route that found nothing. Called by the CLI and plugin rather
 * than the router: cached routes must count as repeats, and benchmarks must not.
 */
export function recordRouteGap(root, task, result) {
  if (result.outcome !== 'NO_ROUTE' || result.trivial) return false;
  return recordGap(root, task, { reason: result.suggestions?.consider?.length ? 'shortlist-only' : 'no-match' });
}

/** Gaps seen at least `minCount` times, grouped by the words used, most frequent first. */
export function summarizeGaps(root, { minCount = 2, limit = 10 } = {}) {
  let lines;
  try {
    lines = fs.readFileSync(gapFile(root), 'utf8').split('\n');
  } catch {
    return [];
  }
  const groups = new Map();
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry?.task) continue;
    const key = [...new Set(tokenize(entry.task))].sort().join(' ') || entry.task.toLowerCase();
    const group = groups.get(key) || { task: entry.task, count: 0, lastSeen: '' };
    group.count++;
    if (String(entry.at) >= group.lastSeen) Object.assign(group, { task: entry.task, lastSeen: String(entry.at) });
    groups.set(key, group);
  }
  return [...groups.values()]
    .filter((g) => g.count >= minCount)
    .sort((a, b) => b.count - a.count || b.lastSeen.localeCompare(a.lastSeen))
    .slice(0, limit);
}
