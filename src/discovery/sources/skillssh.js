import path from 'node:path';

const BASE = 'https://skills.sh';

// skills.sh search returns identifiers and install counts but no descriptions.
// Descriptions are resolved lazily, only for shortlisted results, by reading the
// frontmatter of the matching SKILL.md in the source repository.
export class SkillsShSource {
  constructor({ http, github }) {
    this.http = http;
    this.github = github;
  }

  async search(query, { limit = 10 } = {}) {
    const res = await this.http.get(`${BASE}/api/search?q=${encodeURIComponent(query)}`, { json: true, ttl: 6 * 60 * 60 * 1000 });
    return (res.skills || []).slice(0, limit).map((s) => ({
      id: s.id,
      name: s.name || s.skillId,
      description: '',
      source: { type: 'skills.sh', repo: s.source, skillId: s.skillId, url: `${BASE}/${s.id}` },
      installs: s.installs,
      trust: 'untrusted',
      installed: false,
      resolved: false,
    }));
  }

  async resolve(entry) {
    const repo = entry.source.repo;
    // "." and ".." segments would be collapsed by URL parsing into a different API path.
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split('/').some((part) => /^\.+$/.test(part))) return { ...entry, resolveError: `unsupported source ${repo}` };
    const tree = await this.github.tree(repo, undefined, { pin: false });
    const skillFiles = tree.entries.filter((e) => /(^|\/)SKILL\.md$/.test(e.path));
    const want = String(entry.source.skillId || entry.name || '').toLowerCase();
    if (!want) return { ...entry, resolveError: 'search result has no skill id' };
    // Directory names often drop the vendor prefix used in skill ids.
    const ranked = skillFiles
      .map((e) => {
        const dir = path.posix.basename(path.posix.dirname(e.path)).toLowerCase();
        const score = dir === want ? 3 : want.endsWith(dir) || dir.endsWith(want) ? 2 : want.includes(dir) || dir.includes(want) ? 1 : 0;
        return { e, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    for (const { e } of ranked) {
      const meta = await this.github.skillMeta(repo, tree.ref, e.path, { size: e.size });
      if (meta.name.toLowerCase() === want || ranked.length === 1) {
        return { ...meta, id: entry.id, installs: entry.installs, resolved: true, source: { ...meta.source, skillsSh: entry.source.url } };
      }
    }
    return { ...entry, resolveError: 'no matching SKILL.md found in source repository' };
  }
}
