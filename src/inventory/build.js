import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseFrontmatter } from '../core/frontmatter.js';
import { readJson, writeJson } from '../core/paths.js';
import { tokensFromBytes } from '../core/tokens.js';
import { inferCapabilities, inferCategory } from '../router/capabilities.js';
import { checkLicence, scanContent } from '../security/scanner.js';
import { jaccard, tokenize } from '../core/text.js';
import { adviceBoundary, OFFENSIVE, selectCanonical } from './canonical.js';

const REPO_POLICY = {
  'anthropics/skills': { catalog: false, reason: 'Already catalogued. Repository licence is absent; import stays per skill.' },
  'vercel-labs/agent-skills': { catalog: false, reason: 'Already catalogued. Repository licence is absent.' },
  'obra/superpowers': { catalog: false, reason: 'Already catalogued.' },
  'DietrichGebert/ponytail': { catalog: false, reason: 'Already catalogued. Canonical skills/ only.' },
  'trailofbits/skills': { catalog: false, decision: 'REVIEW', reason: 'CC-BY-SA-4.0 requires share-alike review before any copy or adaptation.' },
  'remotion-dev/skills': { catalog: false, decision: 'REVIEW', reason: 'No repository LICENSE and skills do not declare a licence.' },
  'angular/skills': { catalog: false, decision: 'REVIEW', reason: 'Skill frontmatter claims MIT, but the repository has no LICENSE file.' },
  'kaomei/stickman-video-director': { catalog: false, decision: 'REJECT', reason: 'SKILL.md is identical to doorlessai/stickman-video-director; treated as a mirror.' },
};

function git(repoDir, args) {
  return execFileSync('git', ['-c', 'safe.directory=*', ...args], { cwd: repoDir, encoding: 'utf8' }).trim();
}

function detectLicence(repoDir) {
  for (const name of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING']) {
    const file = path.join(repoDir, name);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8').slice(0, 800);
    if (/Attribution-ShareAlike|CC BY-SA|CC-BY-SA/i.test(text)) return 'CC-BY-SA-4.0';
    if (/Apache License/i.test(text)) return 'Apache-2.0';
    if (/MIT License|Permission is hereby granted, free of charge/i.test(text)) return 'MIT';
    return 'NOASSERTION';
  }
  return null;
}

function walkSkills(dir, base = dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSkills(full, base, acc);
    else if (entry.name === 'SKILL.md') acc.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return acc;
}

function quality(text) {
  const { data, body } = parseFrontmatter(text);
  const checks = [
    Boolean(data.name && data.description),
    String(data.description || '').length >= 60,
    /^#{1,3} /m.test(body),
    /when to use|use when|use this skill/i.test(`${body}\n${data.description || ''}`),
    /^\s*(\d+\.|- )\s+\S/m.test(body),
    body.length >= 300 && body.length <= 40000,
    /verif|validat|check|test/i.test(body),
  ];
  return Number((checks.filter(Boolean).length / checks.length).toFixed(3));
}

function siblingLicence(repoDir, skillFile) {
  const dir = path.join(repoDir, path.posix.dirname(skillFile));
  for (const name of ['LICENSE', 'LICENSE.txt', 'LICENSE.md']) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8').slice(0, 400);
    if (/MIT License|Permission is hereby granted, free of charge/i.test(text)) return 'MIT';
    if (/Apache License/i.test(text)) return 'Apache-2.0';
  }
  return null;
}

function scriptsNear(tree, skillFile) {
  const dir = path.posix.dirname(skillFile);
  const prefix = dir === '.' ? '' : `${dir}/`;
  return tree.filter((p) => p.startsWith(prefix) && /\.(sh|ps1|py|js|mjs|cjs|ts|bat|cmd)$/i.test(p) && !p.slice(prefix.length).includes('/scripts/') === false || (p.startsWith(`${prefix}scripts/`) && /\.(sh|ps1|py|js|mjs|cjs|ts|bat|cmd)$/i.test(p)));
}

export function buildFromClones({ root, clonesDir, linksFile }) {
  const previous = readJson(path.join(root, 'registry', 'external-catalog.json'), { skills: [], repositories: {} });
  const skills = [];
  const rejected = [];
  const repositories = [];
  const catalogAdds = [];

  const cloneNames = fs.existsSync(clonesDir) ? fs.readdirSync(clonesDir) : [];
  for (const folder of cloneNames) {
    const repoDir = path.join(clonesDir, folder);
    if (!fs.existsSync(path.join(repoDir, '.git'))) continue;
    const repo = folder.replace('__', '/');
    const policy = REPO_POLICY[repo] || {};
    let commit = null;
    let tree = [];
    try {
      commit = git(repoDir, ['rev-parse', 'HEAD']);
      // -z: without it git quotes non-ASCII paths and their SKILL.md is skipped.
      tree = git(repoDir, ['ls-tree', '-r', '-z', '--name-only', 'HEAD']).split('\0').filter(Boolean);
    } catch {
      tree = walkSkills(repoDir);
    }
    const licence = detectLicence(repoDir);
    const skillFiles = tree.filter((p) => /(^|\/)SKILL\.md$/.test(p));
    const { kept, rejected: mirrored } = selectCanonical(skillFiles);
    process.stderr.write(`reviewed ${repo} (${kept.length} canonical)\n`);
    repositories.push({
      repo,
      url: `https://github.com/${repo}`,
      commit,
      license: licence,
      skillFiles: skillFiles.length,
      canonicalSkills: kept.length,
      mirroredOrExcluded: mirrored.length,
      policy: policy.reason || null,
    });
    for (const item of mirrored) {
      rejected.push({
        id: `${repo}/${item.path}`,
        name: item.path,
        sourceRepository: repo,
        originalPath: item.path,
        decision: 'REJECT',
        reason: item.reason,
        importStatus: 'rejected',
      });
    }
    for (const file of kept) {
      const abs = path.join(repoDir, file);
      if (!fs.existsSync(abs)) continue;
      const text = fs.readFileSync(abs, 'utf8');
      const { data } = parseFrontmatter(text);
      const name = String(data.name || path.posix.basename(path.posix.dirname(file)));
      const description = String(data.description || '').trim();
      const fileLicence = data.license || siblingLicence(repoDir, file) || null;
      const resolved = fileLicence || licence;
      const scan = scanContent(file, text);
      const scripts = tree.filter((p) => p.startsWith(`${path.posix.dirname(file)}/`) && /\.(sh|ps1|py|js|mjs|cjs|ts|bat|cmd)$/i.test(p));
      const offensive = OFFENSIVE.test(`${name} ${file} ${description}`);
      const licenceCheck = checkLicence(resolved);
      let decision = policy.decision || 'REUSE';
      let reason = policy.reason || 'Canonical skill with a declared allowlisted licence.';
      if (offensive) {
        decision = 'REJECT';
        reason = 'Operational offensive-security skill; recorded and excluded from the searchable catalogue.';
      } else if (!description) {
        decision = 'REJECT';
        reason = 'Missing description.';
      } else if (scan.some((f) => f.severity === 'critical')) {
        decision = 'REVIEW';
        reason = 'Static scan found a critical instruction pattern. Scripts were not executed.';
      } else if (!licenceCheck.compatible) {
        decision = 'REVIEW';
        reason = licenceCheck.note;
      } else if (policy.catalog === false && policy.decision) {
        decision = policy.decision;
        reason = policy.reason;
      }
      const meta = {
        id: `${repo}/${name}`,
        name,
        description,
        tags: [],
        capabilities: [],
      };
      meta.capabilities = inferCapabilities(meta);
      meta.category = inferCategory(meta);
      const record = {
        id: meta.id,
        name,
        description,
        category: meta.category,
        subcategory: path.posix.dirname(file).split('/').slice(-2, -1)[0] || null,
        capabilities: meta.capabilities,
        tags: [],
        trigger: description.slice(0, 240),
        sourceRepository: repo,
        author: repo.split('/')[0],
        originalPath: path.posix.dirname(file),
        license: resolved,
        fileLicense: fileLicence,
        repositoryLicense: licence,
        version: data.metadata?.version || data.version || commit,
        commit,
        supportedAgents: ['generic'],
        scripts,
        securityAssessment: scan.length ? 'review' : 'static-pass-skill-md-only',
        evaluationStatus: 'reviewed',
        qualityScore: quality(text),
        compatibilityScore: 0.8,
        contextTokens: tokensFromBytes(Buffer.byteLength(text)),
        trustLevel: 'Quarantined',
        decision,
        reason,
        importStatus: decision === 'REJECT' ? 'rejected' : decision === 'REVIEW' ? 'review' : policy.catalog === false ? 'already-catalogued' : 'catalogued',
        adviceBoundary: adviceBoundary(`${name} ${description} ${text.slice(0, 1500)}`),
      };
      if (decision === 'REJECT') rejected.push(record);
      else skills.push(record);

      const already = previous.skills.some((s) => s.id === record.id);
      if (!already && policy.catalog !== false && decision === 'REUSE' && licenceCheck.compatible) {
        catalogAdds.push({
          id: record.id,
          name,
          description,
          tags: [],
          platforms: ['generic'],
          kind: 'skill',
          source: { type: 'github', repo, ref: 'main', path: record.originalPath, url: `https://github.com/${repo}/tree/main/${record.originalPath}`, license: resolved },
          license: resolved,
          version: record.version,
          trust: 'untrusted',
          installed: false,
          contextTokens: { full: record.contextTokens },
          capabilities: record.capabilities,
          category: record.category,
        });
      }
    }
  }

  const discoveredSources = [];
  if (linksFile && fs.existsSync(linksFile)) {
    const text = fs.readFileSync(linksFile, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\d+\t([^\t]+)\t(.*)$/);
      if (!m) continue;
      const reviewed = repositories.some((r) => r.repo.toLowerCase() === m[1].toLowerCase());
      discoveredSources.push({ repo: m[1], mentionedBy: m[2].split(','), status: reviewed ? 'reviewed' : 'discovered-unreviewed' });
    }
  }

  const groups = [];
  const byName = new Map();
  for (const skill of skills) {
    const key = skill.name.toLowerCase();
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(skill);
  }
  for (const [name, members] of byName) {
    if (members.length < 2) continue;
    const ranked = [...members].sort((a, b) => b.qualityScore - a.qualityScore);
    groups.push({
      id: `name:${name}`,
      kind: 'same-name',
      default: ranked[0].id,
      members: ranked.map((m) => m.id),
      note: 'Same skill name from different publishers. Keep alternatives when the instructions differ.',
    });
  }
  // Compare only skills that share a rare description token. All-pairs
  // comparison across thousands of skills is unnecessary for grouping.
  const buckets = new Map();
  const tokenized = skills.map((skill) => ({ skill, tokens: tokenize(skill.description) }));
  for (const item of tokenized) {
    for (const token of new Set(item.tokens.filter((t) => t.length > 5))) {
      if (!buckets.has(token)) buckets.set(token, []);
      buckets.get(token).push(item);
    }
  }
  const compared = new Set();
  for (const members of buckets.values()) {
    if (members.length < 2 || members.length > 40) continue;
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const a = members[i];
        const b = members[j];
        if (a.skill.sourceRepository === b.skill.sourceRepository) continue;
        const key = [a.skill.id, b.skill.id].sort().join('|');
        if (compared.has(key)) continue;
        compared.add(key);
        const sim = jaccard(a.tokens, b.tokens);
        if (sim >= 0.72) {
          groups.push({
            id: `desc:${key}`,
            kind: 'description-overlap',
            similarity: Number(sim.toFixed(3)),
            members: [a.skill.id, b.skill.id],
            default: a.skill.qualityScore >= b.skill.qualityScore ? a.skill.id : b.skill.id,
          });
        }
      }
    }
  }

  const catalogSkills = [...previous.skills];
  const seen = new Set(catalogSkills.map((s) => s.id));
  for (const skill of catalogAdds) {
    if (seen.has(skill.id)) continue;
    seen.add(skill.id);
    catalogSkills.push(skill);
  }
  catalogSkills.sort((a, b) => a.id.localeCompare(b.id));

  const counts = {
    discoveredRepositories: discoveredSources.length,
    reviewedRepositories: repositories.length,
    reviewedSkills: skills.length + rejected.filter((r) => r.evaluationStatus === 'reviewed').length,
    cataloguedSkills: catalogSkills.length,
    newlyCatalogued: catalogAdds.length,
    rejected: rejected.length,
    review: skills.filter((s) => s.decision === 'REVIEW').length,
    reuse: skills.filter((s) => s.decision === 'REUSE').length,
  };

  const inventory = {
    version: 1,
    generatedAt: new Date().toISOString(),
    counts,
    repositories,
    skills,
    rejected,
    discoveredSources,
  };
  writeJson(path.join(root, 'registry', 'inventory.json'), inventory);
  writeJson(path.join(root, 'registry', 'relationships.json'), { version: 1, generatedAt: inventory.generatedAt, groups });
  writeJson(path.join(root, 'registry', 'provenance.json'), {
    version: 1,
    generatedAt: inventory.generatedAt,
    records: skills.map((s) => ({ id: s.id, repo: s.sourceRepository, path: s.originalPath, commit: s.commit, license: s.license, fileLicense: s.fileLicense })),
  });
  const catalogRepos = { ...(previous.repositories || {}) };
  for (const repo of repositories) {
    if (REPO_POLICY[repo.repo]?.catalog === false && catalogRepos[repo.repo]) continue;
    if (REPO_POLICY[repo.repo]?.catalog === false) continue;
    catalogRepos[repo.repo] = {
      ...(catalogRepos[repo.repo] || {}),
      ref: 'main',
      commit: repo.commit,
      license: repo.license,
      skills: catalogSkills.filter((s) => s.source?.repo === repo.repo).length,
      harvestedAt: inventory.generatedAt,
      method: 'local-sparse-clone',
    };
  }
  writeJson(path.join(root, 'registry', 'external-catalog.json'), {
    ...previous,
    version: 1,
    generatedAt: inventory.generatedAt,
    count: catalogSkills.length,
    repositories: catalogRepos,
    skills: catalogSkills,
  });
  return counts;
}

if (process.argv[1] && process.argv[1].endsWith('build.js')) {
  const clonesDir = process.argv[2];
  const linksFile = process.argv[3];
  const root = process.argv[4] || process.cwd();
  console.log(JSON.stringify(buildFromClones({ root, clonesDir, linksFile }), null, 2));
}
