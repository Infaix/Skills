// Gap-fill helpers for uncovered skill search. Discovery still never installs.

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
