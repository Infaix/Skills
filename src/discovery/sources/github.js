import path from 'node:path';
import { parseFrontmatter } from '../../core/frontmatter.js';
import { tokensFromBytes } from '../../core/tokens.js';
import { inferCapabilities, inferCategory } from '../../router/capabilities.js';
import { declaredLicence, readInfaixMetadata } from '../../registry/infaix-meta.js';
import { isTextFile } from '../../security/scanner.js';

const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';
const FRONTMATTER_BYTES = 4096;

// Identifies what kinds of agent resources a repository contains from its file
// tree alone. Repositories are never cloned to answer this.
export function detectSkillLayout(paths) {
  const skills = paths.filter((p) => /(^|\/)SKILL\.md$/.test(p));
  const hermes = skills.filter((p) => /^skills\/[^/]+\/[^/]+\/SKILL\.md$/.test(p));
  const openclaw = skills.filter((p) => /^skills\/[^/]+\/SKILL\.md$/.test(p));
  if (hermes.length && openclaw.length) return { layout: 'mixed', hermes: hermes.length, openclaw: openclaw.length };
  if (hermes.length) return { layout: 'hermes', hermes: hermes.length, openclaw: 0 };
  if (openclaw.length) return { layout: 'openclaw', hermes: 0, openclaw: openclaw.length };
  return { layout: skills.length ? 'other' : 'none', hermes: 0, openclaw: 0 };
}

export function classifyTree(paths) {
  const has = (re) => paths.filter((p) => re.test(p));
  const kinds = {
    skill: has(/(^|\/)SKILL\.md$/),
    plugin: has(/(^|\/)(plugin|marketplace)\.json$|^\.opencode\/plugins?\/|(^|\/)gemini-extension\.json$/),
    agent: has(/\.agent\.md$|(^|\/)agents\/[^/]+\.md$/),
    prompt: has(/\.prompt\.md$|(^|\/)prompts\/[^/]+\.md$/),
    instructions: has(/\.instructions\.md$|(^|\/)(AGENTS|CLAUDE|GEMINI)\.md$|^\.cursor\/rules\/|\.mdc$/),
    workflow: has(/(^|\/)workflows?\/[^/]+\.(md|json|ya?ml)$/).filter((p) => !p.startsWith('.github/workflows/')),
    tool: has(/(^|\/)mcp\.json$|(^|\/)\.mcp\.json$|(^|\/)hooks\/[^/]+\.(json|js|sh)$/),
    command: has(/(^|\/)commands?\/[^/]+\.md$/),
  };
  return {
    ...Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, { count: v.length, sample: v.slice(0, 5) }])),
    layout: detectSkillLayout(paths),
  };
}

export class GitHubSource {
  constructor({ http }) {
    this.http = http;
  }

  repoMeta(repo) {
    return this.http.get(`${API}/repos/${repo}`, { json: true });
  }

  async resolveCommit(repo, ref) {
    const target = encodeURIComponent(ref || 'HEAD');
    const commit = await this.http.get(`${API}/repos/${repo}/commits/${target}`, { json: true });
    return commit.sha;
  }

  // `pin` resolves the ref to a commit first, so files fetched afterwards come from the same snapshot.
  // Listing callers pass pin: false to save the extra API call.
  async tree(repo, ref, { pin = true } = {}) {
    const requested = ref || (await this.repoMeta(repo)).default_branch;
    if (!requested || String(requested).includes('..') || String(requested).includes('\\') || String(requested).startsWith('/')) {
      throw new Error(`Invalid git ref "${requested}"`);
    }
    let commit = null;
    if (/^[0-9a-f]{40}$/i.test(requested)) commit = requested;
    else if (pin) commit = await this.resolveCommit(repo, requested).catch(() => null);
    const t = await this.http.get(`${API}/repos/${repo}/git/trees/${String(commit || requested).split("/").map(encodeURIComponent).join("/")}?recursive=1`, { json: true });
    return { ref: requested, commit, sha: t.sha, truncated: t.truncated, entries: t.tree || [] };
  }

  raw(repo, ref, file, { range, binary = false } = {}) {
    const pinned = String(ref).split('/').map(encodeURIComponent).join('/');
    return this.http.get(`${RAW}/${repo}/${pinned}/${file.split('/').map(encodeURIComponent).join('/')}`, { range, binary });
  }

  // Metadata for one SKILL.md fetched with a byte range: only the frontmatter.
  async skillMeta(repo, ref, file, { size, license, kindHint = 'skill' } = {}) {
    const head = await this.raw(repo, ref, file, { range: FRONTMATTER_BYTES });
    const { data } = parseFrontmatter(head);
    const infaix = readInfaixMetadata(data);
    const dir = path.posix.dirname(file);
    const name = String(data.name || infaix.id || path.posix.basename(dir));
    const declared = data.license || infaix.license || null;
    const meta = {
      id: `${repo}/${name}`,
      name,
      description: String(data.description || infaix.description || '').trim(),
      tags: infaix.tags || [],
      platforms: infaix.platforms?.length ? infaix.platforms : ['generic'],
      kind: kindHint,
      source: {
        type: 'github',
        repo,
        ref,
        path: dir,
        url: `https://github.com/${repo}/tree/${ref}/${dir}`,
        license: declaredLicence(declared),
        repoLicense: license || null,
      },
      license: declaredLicence(declared),
      version: infaix.version || data.metadata?.version || data.version || null,
      trust: 'untrusted',
      installed: false,
      contextTokens: { full: tokensFromBytes(size) },
    };
    meta.capabilities = inferCapabilities(meta);
    meta.category = inferCategory(meta);
    return meta;
  }

  // Harvests Level 0 metadata for every skill in a repository: one tree call
  // plus one small ranged request per SKILL.md.
  async harvest(repo, { ref, include, exclude, concurrency = 8 } = {}) {
    const meta = await this.repoMeta(repo);
    const tree = await this.tree(repo, ref || meta.default_branch, { pin: false });
    const paths = tree.entries.map((e) => e.path);
    const sizes = Object.fromEntries(tree.entries.map((e) => [e.path, e.size]));
    let skillFiles = paths.filter((p) => /(^|\/)SKILL\.md$/.test(p));
    if (include) skillFiles = skillFiles.filter((p) => new RegExp(include).test(p));
    if (exclude) skillFiles = skillFiles.filter((p) => !new RegExp(exclude).test(p));

    const results = [];
    for (let i = 0; i < skillFiles.length; i += concurrency) {
      const batch = skillFiles.slice(i, i + concurrency);
      const metas = await Promise.all(
        batch.map((f) =>
          this.skillMeta(repo, tree.commit || tree.ref, f, { size: sizes[f], license: meta.license?.spdx_id }).catch((err) => ({ error: String(err.message || err), path: f })),
        ),
      );
      results.push(...metas);
    }
    return {
      repo,
      ref: tree.ref,
      treeSha: tree.sha,
      license: meta.license?.spdx_id || null,
      pushedAt: meta.pushed_at,
      stars: meta.stargazers_count,
      description: meta.description,
      resources: classifyTree(paths),
      layout: detectSkillLayout(paths),
      skills: results.filter((r) => !r.error),
      errors: results.filter((r) => r.error),
      truncated: Boolean(tree.truncated),
    };
  }

  // Repository-level search: returns repositories, not skills. Their contents are
  // only classified (one tree call) if the caller shortlists them.
  async searchRepos(query, { limit = 5, skillsOnly = true } = {}) {
    const scoped = skillsOnly
      ? `${query} in:name,description,readme (topic:agent-skills OR topic:claude-skills OR "SKILL.md")`
      : `${query} in:name,description,readme`;
    const q = encodeURIComponent(scoped);
    const res = await this.http.get(`${API}/search/repositories?q=${q}&sort=updated&per_page=${limit}`, { json: true, ttl: 6 * 60 * 60 * 1000 });
    return (res.items || []).map((r) => ({
      id: `github:${r.full_name}`,
      name: r.name,
      description: r.description || '',
      kind: 'repository',
      source: { type: 'github', repo: r.full_name, ref: r.default_branch, url: r.html_url, license: r.license?.spdx_id || null },
      license: r.license?.spdx_id || null,
      pushedAt: r.pushed_at,
      stars: r.stargazers_count,
      trust: 'untrusted',
      installed: false,
    }));
  }

  // Fetches every file of one skill directory for inspection (never execution).
  // Text files come back as strings, everything else as Buffers. Files left out by the
  // limits (or by a truncated tree listing) are reported in `omitted`, never dropped silently.
  async fetchSkillFiles(repo, ref, dir, { maxFiles = 40, maxBytes = 512 * 1024 } = {}) {
    const tree = await this.tree(repo, ref);
    const prefix = dir.endsWith('/') ? dir : `${dir}/`;
    const all = tree.entries.filter((e) => e.type === 'blob' && e.path.startsWith(prefix));
    const fitting = all.filter((e) => e.size <= maxBytes);
    const blobs = fitting.slice(0, maxFiles);
    const kept = new Set(blobs.map((b) => b.path));
    const omitted = all.filter((e) => !kept.has(e.path)).map((e) => ({ path: e.path.slice(prefix.length), reason: e.size > maxBytes ? `larger than ${maxBytes} bytes` : `beyond the ${maxFiles}-file limit` }));
    const files = {};
    for (const b of blobs) {
      const rel = b.path.slice(prefix.length);
      files[rel] = await this.raw(repo, tree.commit || tree.ref, b.path, { binary: !isTextFile(rel) });
    }
    return { files, ref: tree.ref, treeSha: tree.sha, commit: tree.commit || null, omitted, truncated: Boolean(tree.truncated) };
  }
}
