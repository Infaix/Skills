import fs from 'node:fs';
import path from 'node:path';
import { expandHome, readJson, statePaths } from '../core/paths.js';
import { HttpClient, httpStats } from '../core/http.js';
import { estimateTokens } from '../core/tokens.js';
import { toLevel0 } from '../core/schema.js';
import { scanDirectory } from '../registry/indexer.js';
import { renderLevel0 } from '../registry/registry.js';
import { bm25Search } from './search.js';
import { GitHubSource } from './sources/github.js';
import { SkillsShSource } from './sources/skillssh.js';

export const TIERS = ['installed', 'local', 'catalog', 'skills.sh', 'github'];
const EXTERNAL_TIERS = new Set(['skills.sh', 'github']);

export class DiscoveryEngine {
  constructor({ registry, projectDir = process.cwd(), offline = false, semantic, http } = {}) {
    this.registry = registry;
    this.root = registry.root;
    this.projectDir = projectDir;
    this.sources = readJson(path.join(this.root, 'registry', 'sources.json'), { localPaths: [], approved: [], external: {} });
    this.http = http || new HttpClient({ cacheDir: statePaths(this.root).cache, offline });
    this.github = new GitHubSource({ http: this.http });
    this.skillsSh = new SkillsShSource({ http: this.http, github: this.github });
    this.semantic = semantic;
    this.offline = offline;
    this._local = null;
    this._catalog = null;
  }

  localSkills() {
    if (this._local) return this._local;
    const ownSkills = path.resolve(this.root, 'skills');
    const seen = new Set();
    this._local = [];
    for (const p of this.sources.localPaths || []) {
      const dir = path.resolve(this.projectDir, expandHome(p));
      if (seen.has(dir) || dir.startsWith(ownSkills) || !fs.existsSync(dir)) continue;
      seen.add(dir);
      for (const meta of scanDirectory(dir)) this._local.push({ ...meta, source: { type: 'local', path: meta.path } });
    }
    return this._local;
  }

  catalog() {
    if (!this._catalog) this._catalog = readJson(path.join(this.root, 'registry', 'external-catalog.json'), { skills: [] }).skills;
    return this._catalog;
  }

  corpus(tier) {
    if (tier === 'installed') return this.registry.all();
    if (tier === 'local') return this.localSkills();
    if (tier === 'catalog') return this.catalog();
    return [];
  }

  /**
   * Tiered search. Stops descending once `minResults` matches with at least
   * `goodCoverage` of the query terms are found, so external sources are only
   * contacted when installed and local metadata cannot answer the query.
   */
  async search(query, opts = {}) {
    const {
      limit = 10,
      minResults = 3,
      goodCoverage = 0.5,
      tiers = TIERS,
      external = 'auto',
      category,
      capabilities = [],
      tags = [],
      platform,
      exhaustive = false,
    } = opts;
    const fullQuery = [query, ...capabilities, ...tags].join(' ');
    // Capabilities and tags widen the query rather than filter: external skills
    // often have only inferred capabilities.
    const filter = (d) =>
      (!category || d.category === category) &&
      (!platform || !d.platforms?.length || d.platforms.includes(platform) || d.platforms.includes('generic'));

    const results = [];
    const seen = new Set();
    const report = [];
    const before = { ...httpStats };

    const add = (tier, hits) => {
      for (const h of hits) {
        const key = String(h.doc.name || h.doc.id).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({ ...h.doc, tier, score: Number(h.score.toFixed(3)), coverage: Number((h.coverage ?? 0).toFixed(2)), matched: h.matched });
      }
    };
    const good = () => results.filter((r) => r.coverage >= goodCoverage).length >= minResults;

    for (const tier of tiers) {
      if (!exhaustive && good()) break;
      if (EXTERNAL_TIERS.has(tier)) {
        if (external === 'never' || this.offline) {
          report.push({ tier, skipped: external === 'never' ? 'external disabled' : 'offline' });
          continue;
        }
        if (external === 'auto' && results.length >= minResults && !exhaustive) {
          report.push({ tier, skipped: 'enough local candidates' });
          continue;
        }
      }
      const started = Date.now();
      try {
        let hits;
        if (tier === 'skills.sh') {
          if (this.sources.external?.skillsSh?.enabled === false) continue;
          const docs = await this.skillsSh.search(query, { limit });
          hits = bm25Search(docs, fullQuery, { limit }).concat(docs.map((d) => ({ doc: d, score: 0, coverage: 0, matched: [] })));
        } else if (tier === 'github') {
          if (this.sources.external?.githubSearch?.enabled === false) continue;
          const docs = await this.github.searchRepos(query, { limit: Math.min(limit, 5) });
          hits = docs.map((d) => ({ doc: d, score: 0, coverage: 0, matched: [] }));
        } else {
          hits = bm25Search(this.corpus(tier), fullQuery, { limit, filter });
        }
        add(tier, hits);
        report.push({ tier, searched: true, hits: hits.length, ms: Date.now() - started });
      } catch (err) {
        report.push({ tier, error: String(err.message || err) });
      }
    }

    // AI-assisted ranking is the last resort, used only when deterministic
    // matching produced nothing convincing.
    let semanticUsed = false;
    const best = Math.max(0, ...results.map((r) => r.coverage));
    if (this.semantic && best < 0.34) {
      const pool = [...this.registry.all(), ...this.localSkills(), ...this.catalog()];
      const ranked = await this.semantic(query, pool.map(toLevel0));
      semanticUsed = true;
      for (const { id, score } of ranked.slice(0, limit)) {
        const doc = pool.find((d) => d.id === id);
        if (doc) add('semantic', [{ doc, score, coverage: score, matched: [] }]);
      }
    }

    // BM25 scores are not comparable across tiers (each corpus has its own
    // idf), so equal coverage falls back to tier priority before raw score.
    const rank = (r) => (tiers.includes(r.tier) ? tiers.indexOf(r.tier) : tiers.length);
    const top = results
      .sort((a, b) => b.coverage - a.coverage || rank(a) - rank(b) || b.score - a.score)
      .slice(0, limit);
    return {
      query,
      results: top,
      tiers: report,
      semanticUsed,
      externalRequests: httpStats.requests - before.requests,
      tokens: estimateTokens(renderLevel0(top.map((r) => ({ ...toLevel0(r), description: r.description || '' })))),
    };
  }
}
