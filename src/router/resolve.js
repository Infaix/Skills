import { checkLicence, scanSkillDir } from '../security/scanner.js';
import { evaluateSkill } from '../evaluator/evaluator.js';
import { extractCapabilities } from './capabilities.js';
import { distinctiveSkillQuery } from './router.js';
import { githubSkillFallback, hydrateSkillsSh, matchesNeed } from '../discovery/gap.js';
import path from 'node:path';

const ROLES = ['search', 'evaluate', 'recommend'];

function candidateAction(candidate) {
  if (candidate.installed && candidate.trust && candidate.trust !== 'untrusted' && candidate.collection !== 'quarantine') {
    return 'use-installed';
  }
  if (candidate.collection === 'quarantine' || (candidate.trust === 'untrusted' && candidate.installed)) {
    return `inspect then approve ${candidate.id} (requires approval)`;
  }
  if (candidate.kind === 'repository' || candidate.tier === 'github') {
    return 'classify-then-inspect (requires approval)';
  }
  return 'inspect-then-install (requires approval)';
}

function evaluateCandidate(eco, candidate, task, requiredCaps) {
  const licence = checkLicence(candidate.license || candidate.source?.license);
  let security = { verdict: candidate.installed ? 'unscanned' : 'unscanned', findings: [] };
  if (candidate.installed && candidate.path) {
    security = scanSkillDir(path.join(eco.root, candidate.path));
  }
  const evaluation = candidate.installed
    ? evaluateSkill(candidate, {
        requiredCaps,
        installedIds: new Set(eco.registry.all().map((s) => s.id)),
        security,
        feedback: eco.feedback?.forSkill(candidate.id),
      })
    : null;
  return {
    id: candidate.id,
    tier: candidate.tier || (candidate.installed ? 'installed' : 'external'),
    trust: candidate.trust || 'untrusted',
    license: licence,
    security: { verdict: security.verdict, findings: [...(security.findings || [])].sort((a, b) => ({ critical: 4, high: 3, medium: 2, low: 1 }[b.severity] || 0) - ({ critical: 4, high: 3, medium: 2, low: 1 }[a.severity] || 0)).slice(0, 5) },
    score: evaluation?.score ?? candidate.coverage ?? 0,
    covers: evaluation?.covers || candidate.capabilities || [],
    action: candidateAction(candidate),
    description: candidate.description || '',
  };
}

/**
 * Mini search swarm for uncovered work: search, evaluate, recommend.
 * Never installs, approves or loads a skill.
 */
export async function resolveSkills(eco, task, opts = {}) {
  const { external = 'auto', project, projectDir } = opts;
  eco.registry.load();
  const route = await eco.router.route(task, {
    ...opts,
    external,
    inspect: true,
    cache: false,
    project,
    projectDir,
  });
  const requiredCaps = (route.capabilities || []).map((c) => c.id).filter((id) => id !== 'skill-routing');
  const queryCaps = requiredCaps.length ? requiredCaps : extractCapabilities(task).map((c) => c.id);

  const skillSearch = (route.capabilities || []).some((c) => c.id === 'skill-routing');
  const searchQuery = skillSearch ? distinctiveSkillQuery(task) : task;
  const routed = route.suggestions.external || [];
  const found = routed.length
    ? { results: routed, tiers: route.retrieval?.discovery?.tiers || [], externalRequests: route.retrieval?.discovery?.externalRequests || 0 }
    : await eco.discovery.search(searchQuery, {
        tiers: ['installed', 'local', 'catalog', 'skills.sh', 'github'],
        limit: 8,
        capabilities: queryCaps,
        external,
        exhaustive: true,
      });
  const online = external !== 'never' && !eco.discovery.offline && !eco.discovery.http?.offline;
  if (!routed.length && online) found.results = await hydrateSkillsSh(eco.discovery, found.results);
  if (skillSearch && !routed.length) {
    found.results = found.results.filter((candidate) => matchesNeed(candidate, searchQuery));
    if (online && !found.results.length) {
      try {
        const fallback = await githubSkillFallback(eco.discovery, searchQuery);
        found.results.push(...fallback.filter((candidate) => matchesNeed(candidate, searchQuery)));
      } catch {
        // Gap search stays advisory; a GitHub failure must not block routing.
      }
    }
  }

  const search = {
    role: 'search',
    query: task,
    results: found.results,
    tiers: found.tiers,
    externalRequests: found.externalRequests,
  };

  const pool = [];
  const seen = new Set();
  for (const item of [...(route.suggestions.approval || []).map((s) => eco.registry.get(s.id)).filter(Boolean), ...(route.suggestions.external || []), ...found.results]) {
    const key = String(item.id).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    pool.push(item);
  }

  const evaluate = {
    role: 'evaluate',
    candidates: pool.map((candidate) => evaluateCandidate(eco, candidate, task, queryCaps)),
  };

  const suitable = evaluate.candidates.filter((c) => c.action !== 'use-installed' || route.uncovered.length);
  const actions = [];
  for (const selected of route.selected) {
    actions.push({ id: selected.id, action: 'load selected skill once', reason: selected.reason });
  }
  for (const approval of route.suggestions.approval || []) {
    actions.push({ id: approval.id, action: approval.action, reason: 'named skill is quarantined' });
  }
  for (const candidate of evaluate.candidates) {
    if (route.selected.some((s) => s.id === candidate.id)) continue;
    if ((route.suggestions.approval || []).some((s) => s.id === candidate.id)) continue;
    if (candidate.action === 'use-installed' && !route.uncovered.length && route.selected.length) continue;
    actions.push({
      id: candidate.id,
      action: candidate.action,
      reason: `${candidate.tier}; licence ${candidate.license.status}; security ${candidate.security.verdict}`,
    });
  }
  const others = evaluate.candidates.filter((c) => c.id !== 'infaix-router');
  if (!others.length) {
    actions.push({
      id: null,
      action: 'generate a draft only if this need will recur; drafts stay experimental until approved',
      reason: 'search found no suitable skill',
    });
  }

  const recommend = {
    role: 'recommend',
    actions,
    install: false,
    note: 'Resolve never installs. Inspect, then ask a human to approve.',
  };

  return {
    task,
    installed: false,
    route,
    swarm: { roles: ROLES, search, evaluate, recommend },
    suitable: suitable.length,
  };
}
