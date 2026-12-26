import fs from 'node:fs';
import path from 'node:path';
import { expandHome, readJson, statePaths } from '../core/paths.js';
import { HttpClient, httpStats } from '../core/http.js';
import { estimateTokens } from '../core/tokens.js';
import { toLevel0 } from '../core/schema.js';
import { scanDirectory } from '../registry/indexer.js';
import { renderLevel0 } from '../registry/registry.js';
import { bm25Search } from './search.js';
import { chooseBackend, ftsCandidates } from './fts.js';
import { reciprocalRankFusion } from './fusion.js';
import { GitHubSource } from './sources/github.js';
import { normalizeCatalogSkill } from './catalog.js';
import { SkillsShSource } from './sources/skillssh.js';
import { WellKnownSource } from './sources/wellknown.js';

export const TIERS = ['installed', 'local', 'catalog', 'well-known', 'skills.sh', 'github'];
const EXTERNAL_TIERS = new Set(['well-known', 'skills.sh', 'github']);

export class DiscoveryEngine {
  constructor({ registry, projectDir = process.cwd(), offline = false, semantic, http } = {}) {
    this.registry = registry;
    this.root = registry.root;
    this.projectDir = projectDir;
    this.sources = readJson(path.join(this.root, 'registry', 'sources.json'), { localPaths: [], approved: [], external: {} });
    this.http = http || new HttpClient({ cacheDir: statePaths(this.root).cache, offline });
    this.github = new GitHubSource({ http: this.http });
    this.skillsSh = new SkillsShSource({ http: this.http, github: this.github });
    this.wellKnown = new WellKnownSource({ http: this.http, origins: this.sources.external?.wellKnown?.origins || [] });
    this.semantic = semantic;
    this.offline = offline;
    this._local = null;
    this._catalog = null;
    this._searchCache = new Map();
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
    if (!this._catalog) {
      this._catalog = readJson(path.join(this.root, 'registry', 'external-catalog.json'), { skills: [] }).skills.map(normalizeCatalogSkill);
    }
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
      backend = process.env.INFAIX_SEARCH || 'auto',
    } = opts;
    const cacheKey = JSON.stringify({ index: this.registry.load().index.generatedAt, query, limit, minResults, goodCoverage, tiers, external, category, capabilities, tags, platform, exhaustive, backend, offline: this.offline });
    if (this._searchCache.has(cacheKey)) return structuredClone(this._searchCache.get(cacheKey));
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
        if (tier === 'well-known') {
          if (this.sources.external?.wellKnown?.enabled === false) continue;
          if (!this.wellKnown.origins.length) {
            report.push({ tier, skipped: 'no origins configured' });
            continue;
          }
          const docs = await this.wellKnown.search();
          // The index lists everything the origin publishes, so keep matches only:
          // unrelated entries would count as candidates and stop later tiers.
          hits = bm25Search(docs, fullQuery, { limit });
        } else if (tier === 'skills.sh') {
          if (this.sources.external?.skillsSh?.enabled === false) continue;
          const docs = await this.skillsSh.search(query, { limit });
          hits = bm25Search(docs, fullQuery, { limit }).concat(docs.map((d) => ({ doc: d, score: 0, coverage: 0, matched: [] })));
        } else if (tier === 'github') {
          if (this.sources.external?.githubSearch?.enabled === false) continue;
          const docs = await this.github.searchRepos(query, { limit: Math.min(limit, 5) });
          hits = docs.map((d) => ({ doc: d, score: 0, coverage: 0, matched: [] }));
        } else {
          const corpus = this.corpus(tier);
          if (chooseBackend(backend, corpus.length) === 'fts5' && corpus.length > 200) {
            const cacheFile = path.join(statePaths(this.root).base, `search-${tier}.db`);
            const narrowed = await ftsCandidates(corpus, fullQuery, { limit: Math.max(limit * 40, 400), cacheFile });
            hits = bm25Search(narrowed || corpus, fullQuery, { limit, filter });
          } else {
            hits = bm25Search(corpus, fullQuery, { limit, filter });
          }
        }
        add(tier, hits);
        report.push({ tier, searched: true, hits: hits.length, ms: Date.now() - started });
      } catch (err) {
        report.push({ tier, error: String(err.message || err) });
      }
    }

    // AI-assisted ranking is the last resort, used only when deterministic
    // matching produced nothing convincing.
    // BM25 scores are not comparable across tiers (each corpus has its own
    // idf), so order by whether the match is good enough, then tier priority,
    // then score. Exact coverage is not used: it lets a long description that
    // happens to contain every query word outrank a much stronger match.
    const rank = (r) => (tiers.includes(r.tier) ? tiers.indexOf(r.tier) : tiers.length);
    const lexical = (a, b) => (b.coverage >= goodCoverage) - (a.coverage >= goodCoverage) || rank(a) - rank(b) || b.score - a.score;

    let semanticUsed = false;
    let fusion = null;
    const best = Math.max(0, ...results.map((r) => r.coverage));
    if (this.semantic && best < 0.34) {
      const pool = [...this.registry.all(), ...this.localSkills(), ...this.catalog()];
      const ranked = await this.semantic(query, pool.map(toLevel0));
      semanticUsed = true;
      fusion = reciprocalRankFusion([
        [...results].sort(lexical).map((r) => ({ id: r.id, source: 'lexical' })),
        ranked.map((r) => ({ id: r.id, source: 'semantic' })),
      ], { limit });
      for (const { id, score } of ranked.slice(0, limit)) {
        const doc = pool.find((d) => d.id === id);
        if (doc) add('semantic', [{ doc, score, coverage: score, matched: [] }]);
      }
    }

    const fused = fusion ? new Map(fusion.map((f, i) => [f.id, fusion.length - i])) : null;
    const top = results
      .sort((a, b) => (fused ? (fused.get(b.id) || 0) - (fused.get(a.id) || 0) : 0) || lexical(a, b))
      .slice(0, limit);
    const payload = {
      query,
      results: top,
      tiers: report,
      semanticUsed,
      fusion: fusion ? 'rrf' : null,
      backend,
      externalRequests: httpStats.requests - before.requests,
      tokens: estimateTokens(renderLevel0(top.map((r) => ({ ...toLevel0(r), description: r.description || '' })))),
    };
    this._searchCache.set(cacheKey, payload);
    return structuredClone(payload);
  }
}
