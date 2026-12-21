import { parseFrontmatter } from '../core/frontmatter.js';
import { ENGINE_TRAITS } from '../core/project.js';
import { checkLicence, scanFiles } from '../security/scanner.js';

export const WEIGHTS = {
  relevance: 0.2,
  coverage: 0.2,
  quality: 0.1,
  agentCompat: 0.08,
  projectCompat: 0.1,
  dependencies: 0.05,
  maintenance: 0.05,
  licence: 0.07,
  security: 0.1,
  overhead: 0.05,
};

const DAY = 24 * 60 * 60 * 1000;

function qualityFromContent(text) {
  const { data, body } = parseFrontmatter(text);
  const checks = {
    frontmatter: Boolean(data.name && data.description),
    descriptionLength: String(data.description || '').length >= 60,
    headings: /^#{1,3} /m.test(body),
    whenToUse: /when to use|use when|use this skill|triggers?/i.test(body) || /use when/i.test(String(data.description || '')),
    procedure: /^\s*(\d+\.|- \[ \]|-)\s+\S/m.test(body),
    sizeReasonable: body.length >= 300 && body.length <= 30000,
    validation: /verif|validat|check|test/i.test(body),
  };
  const passed = Object.values(checks).filter(Boolean).length;
  return { score: passed / Object.keys(checks).length, checks };
}

function maintenanceScore(date) {
  if (!date) return 0.6;
  const age = (Date.now() - new Date(date).getTime()) / DAY;
  if (age < 180) return 1;
  if (age < 365) return 0.8;
  if (age < 730) return 0.5;
  return 0.3;
}

function overheadScore(tokens) {
  if (!tokens) return 0.8;
  if (tokens <= 1500) return 1;
  if (tokens <= 4000) return 0.8;
  if (tokens <= 8000) return 0.6;
  return 0.4;
}

/**
 * Scores one candidate skill for one task.
 * ctx: { requiredCaps, project, platform, installedIds, hit, files, content, feedback }
 * `files`/`content` are only supplied once a candidate is shortlisted; before
 * that, quality is estimated from metadata and flagged as unassessed.
 */
const FINDING_RANK = { critical: 4, high: 3, medium: 2, low: 1 };

function rankedFindings(findings = [], limit = 10) {
  return [...findings].sort((a, b) => (FINDING_RANK[b.severity] || 0) - (FINDING_RANK[a.severity] || 0)).slice(0, limit);
}

export function evaluateSkill(skill, ctx = {}) {
  const { requiredCaps = [], project = { traits: [] }, platform = 'opencode', installedIds = new Set(), hit, files, content, feedback, security: scanned } = ctx;
  const flags = [];
  const b = {};
  const caps = skill.capabilities || [];

  const covered = requiredCaps.filter((c) => caps.includes(c));
  b.coverage = requiredCaps.length ? covered.length / requiredCaps.length : 0.5;
  b.relevance = Math.min(1, Math.max(hit?.coverage ?? 0, covered.length ? 0.6 + 0.2 * Math.min(2, covered.length - 1) : 0));

  const text = content || files?.['SKILL.md'];
  let qualityAssessed = false;
  if (text) {
    const q = qualityFromContent(text);
    b.quality = q.score;
    qualityAssessed = true;
    if (!q.checks.frontmatter) flags.push('missing-frontmatter');
  } else {
    b.quality = Math.min(1, (skill.description || '').length / 200) * 0.8;
  }

  const platforms = skill.platforms || [];
  b.agentCompat = !platforms.length || platforms.includes(platform) || platforms.includes('generic') ? 1 : 0.3;
  if (b.agentCompat < 1) flags.push(`not-declared-for-${platform}`);

  const traits = new Set(project.traits || []);
  b.projectCompat = 1;
  const need = skill.activation?.projectHas || [];
  if (need.length && !need.some((t) => traits.has(t))) {
    b.projectCompat = 0.3;
    flags.push(`activation-unmet:${need.join('|')}`);
  }
  const skillEngines = ENGINE_TRAITS.filter((e) => caps.includes(e));
  const projectEngines = ENGINE_TRAITS.filter((e) => traits.has(e));
  if (skillEngines.length && projectEngines.length && !skillEngines.some((e) => projectEngines.includes(e))) {
    b.projectCompat = 0.1;
    flags.push(`engine-mismatch:${skillEngines.join(',')} vs project ${projectEngines.join(',')}`);
  }

  const deps = skill.dependencies || [];
  const missingDeps = deps.filter((d) => !installedIds.has(d));
  b.dependencies = missingDeps.length ? 0.4 : 1;
  if (missingDeps.length) flags.push(`missing-dependencies:${missingDeps.join(',')}`);

  b.maintenance = skill.trust === 'trusted' ? 1 : maintenanceScore(skill.updatedAt || skill.pushedAt);

  const licence = skill.trust === 'trusted' ? { status: 'allowed', compatible: true, note: 'Official Infaix skill.' } : checkLicence(skill.license);
  b.licence = licence.status === 'allowed' ? 1 : licence.status === 'unknown' ? 0.4 : 0.2;
  if (!licence.compatible) flags.push(`licence-${licence.status}`);

  let security = scanned || { verdict: skill.trust === 'trusted' ? 'pass' : 'unscanned', findings: [] };
  if (!scanned && files) security = scanFiles(files);
  b.security = { pass: 1, unscanned: skill.installed ? 0.8 : 0.5, review: 0.5, block: 0 }[security.verdict];
  if (security.verdict === 'block') flags.push('security-block');
  if (security.verdict === 'review') flags.push('security-review-needed');

  // References load on demand, so only SKILL.md counts towards overhead.
  b.overhead = overheadScore(skill.contextTokens?.full);

  let score = Object.entries(WEIGHTS).reduce((s, [k, w]) => s + w * (b[k] ?? 0), 0);

  // Execution history nudges ranking but is capped so a few runs cannot
  // override evaluation.
  let feedbackAdjustment = 0;
  if (feedback && feedback.runs >= 3) {
    feedbackAdjustment = Math.max(-0.1, Math.min(0.1, (feedback.successRate - 0.5) * 0.2));
    score += feedbackAdjustment;
  }
  score = Math.max(0, Math.min(1, score));

  const hardReject = flags.includes('security-block') || b.projectCompat <= 0.1;
  const verdict = hardReject ? 'rejected' : score >= 0.6 ? 'recommended' : score >= 0.45 ? 'acceptable' : 'rejected';

  return {
    id: skill.id,
    score: Number(score.toFixed(3)),
    verdict,
    breakdown: Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Number(v.toFixed(2))])),
    covers: covered,
    qualityAssessed,
    flags,
    licence,
    security: { verdict: security.verdict, findings: rankedFindings(security.findings) },
    feedbackAdjustment,
    popularity: skill.installs ?? skill.stars ?? null,
  };
}

export function renderReport(evaluation, skill = {}) {
  const lines = [
    `Skill: ${evaluation.id}${skill.version ? ` @ ${skill.version}` : ''} (${skill.trust || 'unknown trust'})`,
    `Score: ${evaluation.score} -> ${evaluation.verdict}`,
    `Covers: ${evaluation.covers.join(', ') || 'none of the required capabilities'}`,
    'Breakdown:',
    ...Object.entries(evaluation.breakdown).map(([k, v]) => `  ${k.padEnd(14)} ${v.toFixed(2)}  (weight ${WEIGHTS[k]})`),
    `Quality assessed from content: ${evaluation.qualityAssessed ? 'yes' : 'no (metadata estimate)'}`,
    `Licence: ${evaluation.licence.note}`,
    `Security: ${evaluation.security.verdict}${evaluation.security.findings.length ? ` (${evaluation.security.findings.map((f) => `${f.rule}@${f.file}:${f.line}`).join('; ')})` : ''}`,
  ];
  if (evaluation.flags.length) lines.push(`Flags: ${evaluation.flags.join(', ')}`);
  if (evaluation.popularity != null) lines.push(`Popularity: ${evaluation.popularity} (informational only, not scored)`);
  return lines.join('\n');
}
