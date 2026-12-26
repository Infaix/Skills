import path from 'node:path';
import { readJson, writeJson } from '../core/paths.js';
import { declaredLicence } from '../registry/infaix-meta.js';

export function normalizeCatalogSkill(skill) {
  const license = declaredLicence(skill.license);
  return {
    ...skill,
    license,
    source: skill.source ? { ...skill.source, license } : skill.source,
  };
}

// Harvests Level 0 metadata from approved external repositories into
// registry/external-catalog.json. Skills are catalogued, not installed.
export async function refreshCatalog({ root, github, repos, log = () => {} }) {
  const sources = readJson(path.join(root, 'registry', 'sources.json'), { approved: [] });
  const targets = repos?.length ? sources.approved.filter((s) => repos.includes(s.repo)) : sources.approved;
  const file = path.join(root, 'registry', 'external-catalog.json');
  const previous = readJson(file, { repositories: {}, skills: [] });

  const repositories = { ...previous.repositories };
  let skills = [...previous.skills];

  for (const target of targets) {
    log(`harvesting ${target.repo}`);
    try {
      const h = await github.harvest(target.repo, { include: target.include, exclude: target.exclude });
      repositories[target.repo] = {
        ref: h.ref,
        treeSha: h.treeSha,
        license: h.license,
        pushedAt: h.pushedAt,
        description: h.description,
        declaredKind: target.kind,
        resources: Object.fromEntries(Object.entries(h.resources).map(([k, v]) => [k, v.count])),
        skills: h.skills.length,
        errors: h.errors.length,
        harvestedAt: new Date().toISOString(),
      };
      // A failed fetch or a truncated listing does not mean a skill was removed.
      const failed = new Set(h.errors.map((e) => e.path && path.posix.dirname(e.path)));
      const fresh = h.skills.map((s) => normalizeCatalogSkill({ ...s, pushedAt: h.pushedAt }));
      const freshIds = new Set(fresh.map((s) => s.id));
      const keep = (s) => s.source?.repo !== target.repo || (!freshIds.has(s.id) && (h.truncated || failed.has(s.source.path)));
      skills = skills.filter(keep).concat(fresh);
      log(`  ${h.skills.length} skills, ${h.errors.length} errors${h.truncated ? ' (tree listing truncated; unlisted entries kept)' : ''}`);
    } catch (err) {
      repositories[target.repo] = { ...(repositories[target.repo] || {}), error: String(err.message || err) };
      log(`  failed: ${err.message || err}; keeping previous catalogue entries`);
    }
  }

  // The same skill is often mirrored under several platform folders.
  const seen = new Set();
  skills = skills.filter((s) => (seen.has(s.id) ? false : seen.add(s.id))).map(normalizeCatalogSkill);
  skills.sort((a, b) => a.id.localeCompare(b.id));
  const catalog = { version: 1, generatedAt: new Date().toISOString(), count: skills.length, repositories, skills };
  writeJson(file, catalog);
  return catalog;
}
