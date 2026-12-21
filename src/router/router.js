import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_ALLOWED_TRUST } from '../core/schema.js';
import { readJson, statePaths } from '../core/paths.js';
import { parseFrontmatter } from '../core/frontmatter.js';
import { containsPhrase, jaccard, normalize, tokenize } from '../core/text.js';
import { activeProfileId, getProfile, profileBoost, readDisabled } from '../profiles/profiles.js';
import { detectProject, ENGINE_TRAITS } from '../core/project.js';
import { estimateTokens } from '../core/tokens.js';
import { evaluateSkill } from '../evaluator/evaluator.js';
import { githubSkillFallback, hydrateSkillsSh, matchesNeed } from '../discovery/gap.js';
import { extractCapabilities, isTrivialTask, loadTaxonomy, phaseIndex } from './capabilities.js';
import { readRouteCache, routeCacheKey, writeRouteCache } from './cache.js';

const BLOCKED_TRUST = new Set(['untrusted']);

function skillNeedles(skill) {
  return [skill.id, String(skill.id || '').replace(/-/g, ' '), skill.name, ...(skill.aliases || [])]
    .map((value) => String(value || '').trim())
    .filter((value) => value.length >= 3);
}

export function findNamedSkills(task, skills) {
  const norm = normalize(task);
  return skills.filter((skill) => skillNeedles(skill).some((needle) => containsPhrase(norm, needle)));
}

const METADATA_GATED_TRUST = new Set(['approved', 'approved-modified']);

export function routingTriggers(skill) {
  return [...new Set([
    skill.id,
    String(skill.id || '').replace(/-/g, ' '),
    skill.name,
    ...(skill.aliases || []),
    ...(skill.useWhen || []),
  ])]
    .map((value) => String(value || '').trim())
    .filter((value) => value.length >= 3 && value.length <= 80);
}

export function matchesRoutingMetadata(skill, task) {
  const norm = normalize(task);
  return routingTriggers(skill).some((needle) => containsPhrase(norm, needle));
}

function metadataGated(skill) {
  return METADATA_GATED_TRUST.has(skill.trust);
}

const SKILL_SEARCH_NOISE = new Set([
  'skill', 'skills', 'github', 'find', 'search', 'route', 'router', 'catalog', 'catalogue',
  'test', 'tests', 'testing', 'module', 'modules', 'code',
]);

function queryWords(text) {
  return normalize(text).replace(/-/g, ' ').trim().split(/\s+/).filter(Boolean);
}

export function distinctiveSkillQuery(task) {
  const terms = queryWords(task).filter((term) => term.length >= 4 && !SKILL_SEARCH_NOISE.has(term));
  return terms.join(' ') || String(task);
}

function suggestionMatchesNeed(suggestion, query) {
  const terms = queryWords(query).filter((term) => term.length >= 4);
  if (!terms.length) return true;
  const hay = ` ${queryWords(`${suggestion.id} ${suggestion.name || ''} ${suggestion.description || ''} ${(suggestion.tags || []).join(' ')} ${(suggestion.capabilities || []).join(' ')}`).join(' ')} `;
  return terms.some((term) => hay.includes(` ${term} `));
}

const PROJECT_ENGINE_HINT = /\b(player|scene|node|sprite|prefab|gameplay|level|enemy)\b/i;
const UNDERSPECIFIED = /\b(improve|better|review|fix|update|change|help)\b/i;

function negativeHit(skill, task) {
  const norm = normalize(task);
  return (skill.notWhen || []).find((phrase) => containsPhrase(norm, phrase)) || null;
}

function bodyOverlap(root, meta, taskTerms) {
  if (!meta?.path || !taskTerms.length) return 0;
  const file = path.join(root, meta.path, 'SKILL.md');
  if (!fs.existsSync(file)) return 0;
  const { body } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
  const bodyTerms = new Set(tokenize(body));
  return taskTerms.filter((term) => bodyTerms.has(term)).length / taskTerms.length;
}

function projectEngineCaps(task, project, taxonomy, already) {
  const engines = (project.traits || []).filter((trait) => ENGINE_TRAITS.includes(trait));
  if (engines.length !== 1 || already.includes(engines[0]) || !PROJECT_ENGINE_HINT.test(task)) return [];
  const cap = taxonomy.byId[engines[0]];
  return cap ? [{ id: cap.id, category: cap.category, phase: cap.phase, score: 2, evidence: [`project:${engines[0]}`] }] : [];
}

export class SkillRouter {
  constructor({ registry, discovery, feedback, loader, taxonomy = loadTaxonomy() }) {
    this.registry = registry;
    this.discovery = discovery;
    this.feedback = feedback;
    this.loader = loader;
    this.taxonomy = taxonomy;
  }

  /**
   * Decides which installed skills (if any) a task needs. External and
   * generated skills are only ever returned as suggestions; selecting a skill
   * here never installs or executes anything.
   */
  async route(task, opts = {}) {
    const {
      projectDir = process.cwd(),
      project = detectProject(projectDir),
      platform = 'opencode',
      userSelected = [],
      disabled = [],
      profile: profileId,
      allowTrust = DEFAULT_ALLOWED_TRUST,
      includeExperimental = false,
      external = 'auto',
      maxSkills = 4,
      budgetTokens = 16000,
      minScore = 0.45,
      requiredCapabilities,
      load = false,
      inspect = false,
      cache = true,
      ambiguityGap = 0.03,
    } = opts;

    this.registry.load();
    const cacheKey = routeCacheKey({
      task,
      project: project.traits,
      platform,
      userSelected,
      disabled,
      profileId,
      allowTrust,
      includeExperimental,
      external,
      maxSkills,
      budgetTokens,
      minScore,
      requiredCapabilities,
      inspect,
      index: this.registry.index?.generatedAt,
      catalog: this.discovery.catalog().length,
      taxonomy: this.taxonomy.version || 1,
      router: 3,
      feedback: this.feedback?.stats ? JSON.stringify(this.feedback.stats()) : null,
    });
    if (cache && !load && !userSelected.length) {
      const cached = readRouteCache(this.registry.root, cacheKey);
      if (cached) return cached;
    }

    const ledger = this.registry.ledger;
    const ledgerStart = ledger.entries.length;
    const disabledSet = new Set([...disabled, ...readDisabled(this.registry.root)]);
    const revoked = new Set(Object.entries(readJson(statePaths(this.registry.root).lock, { skills: {} }).skills || {}).filter(([, entry]) => entry.revoked).map(([id]) => id));
    for (const id of revoked) disabledSet.add(id);
    const profileName = profileId || activeProfileId(this.registry.root, projectDir);
    const profile = profileName ? getProfile(this.registry.root, profileName) : null;
    let evaluations = new Map();
    const allowed = new Set(allowTrust);
    if (includeExperimental) allowed.add('experimental');
    const taskTerms = tokenize(task);
    const retrieval = { method: 'capability+bm25', candidates: 0, reranked: 0, semantic: false };

    const result = {
      task,
      decision: 'none',
      outcome: 'NO_ROUTE',
      reason: '',
      confidence: 0,
      capabilities: [],
      selected: [],
      dependencies: [],
      conflicts: [],
      rejected: [],
      uncovered: [],
      suggestions: { external: [], generate: null, approval: [] },
      plan: { mode: 'none', steps: [] },
      project: project.traits,
      profile: profile?.id || null,
      budget: null,
      retrieval,
    };

    const finish = () => {
      const entries = ledger.entries.slice(ledgerStart);
      const sum = (lvl) => entries.filter((e) => e.level.startsWith(lvl)).reduce((s, e) => s + e.tokens, 0);
      result.tokens = {
        discovery: sum('L0'),
        selection: sum('L1'),
        loaded: sum('L2'),
        estimatedExecution: result.selected.reduce((s, x) => s + (x.tokens || 0), 0),
      };
      result.tokens.routerOverhead = result.tokens.discovery + result.tokens.selection + estimateTokens(result.capabilities);
      const selectedMeta = result.selected.map((s) => this.registry.get(s.id)).filter(Boolean);
      const full = selectedMeta.reduce((s, m) => s + (m.contextTokens?.full || 0), 0);
      const references = selectedMeta.reduce((s, m) => s + (m.contextTokens?.references || 0), 0);
      const metadata = selectedMeta.reduce((s, m) => s + (m.contextTokens?.level0 || 0), 0);
      result.budget = {
        limit: budgetTokens,
        metadata,
        full,
        references,
        scripts: 0,
        total: full,
        remaining: Math.max(0, budgetTokens - full),
        lazyReferences: true,
        unmetEssential: Boolean(result.uncovered.length && (result.budgetDrops || []).length),
        dropped: result.budgetDrops || [],
      };
      delete result.budgetDrops;
      if (inspect) {
        result.inspector = {
          task,
          intent: result.capabilities.map((c) => c.id),
          capabilities: result.capabilities,
          retrieval: result.retrieval,
          candidatesConsidered: evaluations.size,
          considered: [...evaluations.entries()].map(([id, ev]) => ({
            id,
            score: ev.score,
            verdict: ev.verdict,
            covers: ev.covers,
            profileBoost: ev.profileBoost || 0,
            bodyMatch: ev.bodyMatch || 0,
            breakdown: ev.breakdown,
            selectionReasons: ev.selectionReasons || [],
            rejectionReasons: ev.rejectionReasons || [],
          })),
          rejected: result.rejected,
          selected: result.selected.map((s) => s.id),
          budget: result.budget,
          tokens: result.tokens,
          outcome: result.outcome,
          confidence: result.confidence,
          profile: result.profile,
        };
      }
      if (cache && !load && !userSelected.length) writeRouteCache(this.registry.root, cacheKey, result);
      return result;
    };

    // A trivial-looking task still routes when it names an approved skill or hits its useWhen triggers.
    const triggersSkill = () =>
      this.registry
        .all()
        .some((s) => allowed.has(s.trust) && metadataGated(s) && !disabledSet.has(s.id) && !revoked.has(s.id) && matchesRoutingMetadata(s, task));
    if (!userSelected.length && isTrivialTask(task, this.taxonomy) && !triggersSkill()) {
      result.reason = 'Trivial task; base agent capabilities are sufficient.';
      result.outcome = 'NO_ROUTE';
      return finish();
    }

    const extracted = requiredCapabilities
      ? requiredCapabilities.map((id) => ({ id, ...this.taxonomy.byId[id], score: 2, evidence: ['explicit'] }))
      : extractCapabilities(task, this.taxonomy);
    const hinted = requiredCapabilities ? [] : projectEngineCaps(task, project, this.taxonomy, extracted.map((c) => c.id));
    const capabilities = [...extracted, ...hinted];
    result.capabilities = capabilities.map(({ id, score, evidence }) => ({ id, score, evidence }));
    const required = capabilities.filter((c) => !this.taxonomy.byId[c.id]?.generic).map((c) => c.id);

    const named = findNamedSkills(task, this.registry.all());
    const namedTrusted = [];
    for (const skill of named) {
      if (revoked.has(skill.id)) {
        result.rejected.push({ id: skill.id, reason: 'revoked' });
        continue;
      }
      if (disabledSet.has(skill.id)) {
        result.rejected.push({ id: skill.id, reason: 'explicitly disabled' });
        continue;
      }
      if (BLOCKED_TRUST.has(skill.trust) || skill.collection === 'quarantine') {
        result.rejected.push({ id: skill.id, reason: `trust status "${skill.trust}" cannot be executed` });
        result.suggestions.approval.push({
          id: skill.id,
          trust: skill.trust,
          collection: skill.collection,
          action: `inspect then approve ${skill.id} before it can be loaded`,
        });
        continue;
      }
      if (allowed.has(skill.trust)) namedTrusted.push(skill.id);
    }

    const metadataMatched = [];
    for (const skill of this.registry.all()) {
      if (!allowed.has(skill.trust) || disabledSet.has(skill.id) || revoked.has(skill.id)) continue;
      if (!metadataGated(skill)) continue;
      if (namedTrusted.includes(skill.id) || matchesRoutingMetadata(skill, task)) metadataMatched.push(skill.id);
    }

    const forced = [];
    for (const id of [...new Set([...userSelected, ...namedTrusted, ...metadataMatched])]) {
      const meta = this.registry.get(id);
      if (!meta) result.rejected.push({ id, reason: 'user-selected skill is not installed' });
      else if (revoked.has(id)) result.rejected.push({ id, reason: 'revoked' });
      else if (disabledSet.has(id)) result.rejected.push({ id, reason: 'explicitly disabled' });
      else if (BLOCKED_TRUST.has(meta.trust)) result.rejected.push({ id, reason: `trust status "${meta.trust}" cannot be executed` });
      else forced.push(meta);
    }

    if (!required.length && !forced.length) {
      const underspecified = UNDERSPECIFIED.test(task) && task.trim().split(/\s+/).length <= 6;
      result.outcome = underspecified ? 'AMBIGUOUS' : 'NO_ROUTE';
      result.decision = 'none';
      result.reason = result.suggestions.approval.length
        ? `Named skill(s) ${result.suggestions.approval.map((s) => s.id).join(', ')} are quarantined and need approval before they can be loaded.`
        : underspecified
          ? 'The task is underspecified; clarify the deliverable before loading a skill.'
          : capabilities.length
            ? 'Only generic coding capabilities detected; no specialised skill needed.'
            : 'No skill-relevant capability detected in the task.';
      result.confidence = underspecified ? 0.35 : 0.8;
      return finish();
    }

    const installedIds = new Set(this.registry.all().map((s) => s.id));
    const search = await this.discovery.search(task, { tiers: ['installed'], limit: 15, capabilities: required, external: 'never', exhaustive: true });
    retrieval.method = search.semanticUsed ? 'capability+bm25+semantic-rrf' : 'capability+bm25';
    retrieval.semantic = Boolean(search.semanticUsed);
    const hits = new Map(search.results.map((r) => [r.id, r]));
    const forcedIds = new Set(forced.map((s) => s.id));
    const pool = this.registry
      .all()
      .filter((s) => allowed.has(s.trust) && !disabledSet.has(s.id))
      .filter((s) => !metadataGated(s) || forcedIds.has(s.id) || matchesRoutingMetadata(s, task))
      .filter((s) => forcedIds.has(s.id) || s.capabilities.some((c) => required.includes(c)) || (hits.get(s.id)?.coverage ?? 0) >= 0.5);
    retrieval.candidates = pool.length;
    this.registry.level0(pool);
    for (const s of this.registry.all()) if (disabledSet.has(s.id) && s.capabilities.some((c) => required.includes(c))) result.rejected.push({ id: s.id, reason: 'explicitly disabled' });

    evaluations = new Map();
    for (const s of pool) {
      const blocked = negativeHit(s, task);
      if (blocked) {
        result.rejected.push({ id: s.id, reason: `negative trigger: ${blocked}` });
        continue;
      }
      const ev = evaluateSkill(s, {
        requiredCaps: required,
        project,
        platform,
        installedIds,
        hit: hits.get(s.id),
        feedback: this.feedback?.forSkill(s.id),
      });
      const boost = profileBoost(s, profile);
      if (boost) {
        ev.score = Math.min(1, Number((ev.score + boost).toFixed(3)));
        ev.profileBoost = boost;
      }
      const specialist = required.some((cap) => (s.capabilities || []).includes(cap) && taskTerms.includes(tokenize(cap)[0]));
      if (specialist) ev.score = Math.min(1, Number((ev.score + 0.02).toFixed(3)));
      ev.selectionReasons = [];
      ev.rejectionReasons = [];
      if (ev.covers.length) ev.selectionReasons.push(`covers ${ev.covers.join(', ')}`);
      if (hits.get(s.id)?.matched?.length) ev.selectionReasons.push(`lexical match: ${hits.get(s.id).matched.slice(0, 6).join(', ')}`);
      evaluations.set(s.id, ev);
      if (ev.verdict === 'rejected' || ev.score < minScore || !ev.covers.length) {
        const reason = ev.covers.length ? `score ${ev.score} (${ev.verdict})${ev.flags.length ? `; ${ev.flags.join(', ')}` : ''}` : 'covers no required capability';
        ev.rejectionReasons.push(reason);
        result.rejected.push({ id: s.id, reason });
      }
    }
    const viable = pool.filter((s) => {
      const ev = evaluations.get(s.id);
      return ev && ev.verdict !== 'rejected' && ev.score >= minScore && ev.covers.length;
    });

    const shortlist = new Set();
    for (const cap of required) {
      viable
        .filter((s) => evaluations.get(s.id).covers.includes(cap))
        .sort((a, b) => evaluations.get(b.id).score - evaluations.get(a.id).score)
        .slice(0, 2)
        .forEach((s) => shortlist.add(s.id));
    }

    // Bounded body inspection: only the shortlist, never the whole library,
    // and never recorded as Level 2 context for the agent.
    for (const id of shortlist) {
      const meta = this.registry.get(id);
      const overlap = bodyOverlap(this.registry.root, meta, taskTerms);
      const ev = evaluations.get(id);
      ev.bodyMatch = Number(overlap.toFixed(3));
      if (overlap) {
        ev.score = Math.min(1, Number((ev.score + Math.min(0.03, overlap * 0.03)).toFixed(3)));
        ev.selectionReasons.push(`body overlap ${ev.bodyMatch}`);
      }
      retrieval.reranked++;
    }
    const summaries = new Map([...shortlist].map((id) => [id, this.registry.summary(id)]));

    const chosen = [];
    const covered = new Set();
    let budget = budgetTokens;
    const budgetDrops = [];
    for (const meta of forced) {
      const explicit = userSelected.includes(meta.id);
      if (!explicit && meta.contextTokens.full > budget) {
        budgetDrops.push({ id: meta.id, reason: `needs ~${meta.contextTokens.full} tokens, ${Math.max(0, budget)} remain` });
        continue;
      }
      chosen.push(meta);
      meta.capabilities.filter((c) => required.includes(c)).forEach((c) => covered.add(c));
      budget -= meta.contextTokens.full;
    }
    while (chosen.length < maxSkills) {
      let best = null;
      for (const id of shortlist) {
        if (chosen.some((c) => c.id === id)) continue;
        const meta = this.registry.get(id);
        const ev = evaluations.get(id);
        const gain = ev.covers.filter((c) => !covered.has(c)).length;
        if (!gain) continue;
        if (meta.contextTokens.full > budget) {
          budgetDrops.push({ id, reason: `needs ~${meta.contextTokens.full} tokens, ${Math.max(0, budget)} remain` });
          continue;
        }
        const overlapPenalty = chosen.some((c) => jaccard(c.capabilities || [], meta.capabilities || []) >= 0.8) ? 0.5 : 1;
        const value = ((gain * ev.score) / (1 + meta.contextTokens.full / 4000)) * overlapPenalty;
        if (!best || value > best.value) best = { meta, value };
      }
      if (!best) break;
      chosen.push(best.meta);
      evaluations.get(best.meta.id).covers.forEach((c) => covered.add(c));
      budget -= best.meta.contextTokens.full;
    }
    result.budgetDrops = budgetDrops;

    const snapshot = [...chosen];
    for (let i = 0; i < snapshot.length; i++) {
      for (let j = i + 1; j < snapshot.length; j++) {
        const [a, b] = [snapshot[i], snapshot[j]];
        if (!chosen.includes(a) || !chosen.includes(b)) continue;
        const duplicate = jaccard(a.capabilities || [], b.capabilities || []) >= 0.85 && (evaluations.get(a.id)?.covers || []).every((c) => (evaluations.get(b.id)?.covers || []).includes(c) || (evaluations.get(a.id)?.covers || []).includes(c));
        if (duplicate && !forced.includes(a) && !forced.includes(b)) {
          const loser = (evaluations.get(a.id)?.score ?? 0) >= (evaluations.get(b.id)?.score ?? 0) ? b : a;
          const winner = loser === a ? b : a;
          const winnerCovers = new Set(evaluations.get(winner.id)?.covers || []);
          if ((evaluations.get(loser.id)?.covers || []).every((c) => winnerCovers.has(c))) {
            chosen.splice(chosen.indexOf(loser), 1);
            result.rejected.push({ id: loser.id, reason: `overlapping instructions with ${winner.id}` });
          }
        }
        if (!(a.conflicts || []).includes(b.id) && !(b.conflicts || []).includes(a.id)) continue;
        if (forced.includes(a) && forced.includes(b)) {
          result.conflicts.push({ between: [a.id, b.id], resolution: 'both user-selected; kept, review instructions manually' });
          continue;
        }
        const loser = forced.includes(a) ? b : forced.includes(b) ? a : (evaluations.get(a.id)?.score ?? 0) >= (evaluations.get(b.id)?.score ?? 0) ? b : a;
        if (chosen.includes(loser)) chosen.splice(chosen.indexOf(loser), 1);
        result.conflicts.push({ between: [a.id, b.id], resolution: `dropped ${loser.id}` });
      }
    }

    const depOrder = [];
    const missing = [];
    const visit = (meta, stack = []) => {
      for (const dep of meta.dependencies || []) {
        if (stack.includes(dep)) {
          result.conflicts.push({ between: [meta.id, dep], resolution: 'dependency cycle; dependency skipped' });
          continue;
        }
        const d = this.registry.get(dep);
        if (!d || !allowed.has(d.trust) || disabledSet.has(dep)) {
          missing.push({ skill: meta.id, dependency: dep, reason: !d ? 'not installed' : disabledSet.has(dep) ? 'disabled' : `trust ${d.trust}` });
          continue;
        }
        if (chosen.includes(d) || depOrder.includes(d)) continue;
        visit(d, [...stack, meta.id]);
        depOrder.push(d);
      }
    };
    chosen.forEach((m) => visit(m));
    result.dependencies = [...depOrder.map((d) => ({ id: d.id, requiredBy: chosen.filter((c) => c.dependencies.includes(d.id)).map((c) => c.id) })), ...missing.map((m) => ({ ...m, missing: true }))];

    const finalSet = [...depOrder, ...chosen];
    result.selected = finalSet.map((meta) => {
      const ev = evaluations.get(meta.id);
      return {
        id: meta.id,
        reason: userSelected.includes(meta.id) ? 'user-selected' : namedTrusted.includes(meta.id) ? 'named' : metadataMatched.includes(meta.id) ? 'metadata' : depOrder.includes(meta) ? 'dependency' : `covers ${ev.covers.join(', ')}`,
        covers: ev?.covers || [],
        score: ev?.score ?? null,
        tokens: meta.contextTokens.full,
        trust: meta.trust,
        quality: meta.qualityScore ?? null,
        summary: summaries.get(meta.id)?.summary,
        selectionReasons: ev?.selectionReasons || (depOrder.includes(meta) ? ['dependency'] : metadataMatched.includes(meta.id) ? ['metadata'] : ['user-selected']),
      };
    });
    result.uncovered = required.filter((c) => !covered.has(c));
    result.decision = result.selected.length ? 'skills' : 'none';

    const ranked = viable.slice().sort((a, b) => evaluations.get(b.id).score - evaluations.get(a.id).score);
    let ambiguous = false;
    if (ranked.length >= 2 && result.selected.length) {
      const [first, second] = ranked;
      const gap = evaluations.get(first.id).score - evaluations.get(second.id).score;
      const same = jaccard(evaluations.get(first.id).covers, evaluations.get(second.id).covers) === 1;
      const named = normalize(task);
      const distinguished = [first, second].some((s) => containsPhrase(named, s.id.replace(/-/g, ' ')) || containsPhrase(named, s.name || ''));
      ambiguous = gap < ambiguityGap && same && !distinguished && !forced.length;
    }

    if (ambiguous) {
      result.outcome = 'AMBIGUOUS';
      result.reason = `Top candidates are too close (${ranked[0].id}, ${ranked[1].id}); confirm before loading.`;
      result.confidence = 0.45;
    } else if (result.selected.length) {
      result.outcome = 'ROUTE';
      result.reason = `Selected ${result.selected.length} skill(s) covering ${[...covered].join(', ')}.`;
      const top = result.selected[0]?.score ?? 0.5;
      result.confidence = Number(Math.min(1, top * (result.uncovered.length ? 0.7 : 1)).toFixed(3));
    } else {
      result.outcome = 'NO_ROUTE';
      result.reason = 'No installed skill passed evaluation for the required capabilities.';
      result.confidence = 0.4;
    }

    const skillSearch = required.includes('skill-routing') || result.capabilities.some((c) => c.id === 'skill-routing');
    if (result.uncovered.length || skillSearch) await this.suggest(result, task, external);

    result.plan = this.plan(finalSet, evaluations, depOrder);
    if (load) {
      // One refused skill (blocked scan, pin) must not lose the others' content.
      result.loaded = finalSet.map((m) => {
        if (!this.loader) return this.registry.loadFull(m.id);
        try {
          return this.loader.load(m.id);
        } catch (err) {
          return { id: m.id, error: err.message };
        }
      });
    }
    return finish();
  }

  async suggest(result, task, external) {
    if (external === 'never') return;
    const skillSearch = result.capabilities.some((c) => c.id === 'skill-routing') && !result.uncovered.length;
    const query = skillSearch ? distinctiveSkillQuery(task) : `${task} ${result.uncovered.join(' ')}`.trim();
    const found = await this.discovery.search(query, {
      tiers: ['local', 'catalog', 'well-known', 'skills.sh', 'github'],
      limit: 5,
      capabilities: result.uncovered,
      external,
      exhaustive: true,
    });
    let candidates = found.results.filter((r) => r.tier !== 'installed');
    const online = external !== 'never' && !this.discovery.offline && !this.discovery.http?.offline;
    if (online) candidates = await hydrateSkillsSh(this.discovery, candidates);
    if (skillSearch) {
      candidates = candidates.filter((r) => matchesNeed(r, query) || suggestionMatchesNeed(r, query));
      if (online && !candidates.length) {
        try {
          const fallback = await githubSkillFallback(this.discovery, query);
          candidates = fallback.filter((r) => matchesNeed(r, query));
        } catch {
          candidates = [];
        }
      }
    }
    result.suggestions.external = candidates
      .filter((r) => skillSearch || suggestionMatchesNeed(r, query))
      .filter((r) => !result.uncovered.length || !r.capabilities?.length || r.capabilities.some((c) => result.uncovered.includes(c)) || r.tier === 'skills.sh' || r.tier === 'github')
      .map((r) => ({
        id: r.id,
        name: r.name,
        tier: r.tier,
        description: r.description?.slice(0, 200),
        source: r.source,
        license: r.license || r.source?.license || null,
        action: r.kind === 'repository' ? 'classify-then-inspect (requires approval)' : 'evaluate-then-install (requires approval)',
      }));
    if (!result.suggestions.external.length) {
      result.suggestions.generate = {
        capabilities: result.uncovered,
        action: 'No existing skill found. Generate one only if this capability will recur; otherwise proceed without a skill.',
      };
    }
    result.retrieval.discovery = { tiers: found.tiers, externalRequests: found.externalRequests, cached: false };
  }

  plan(skills, evaluations, deps) {
    if (!skills.length) return { mode: 'none', steps: [] };
    const phaseOf = (m) => {
      if (deps.includes(m)) return -1;
      const caps = evaluations.get(m.id)?.covers?.length ? evaluations.get(m.id).covers : m.capabilities;
      return Math.min(...caps.map((c) => phaseIndex(c, this.taxonomy)));
    };
    const groups = new Map();
    for (const m of skills) {
      const p = phaseOf(m);
      if (!groups.has(p)) groups.set(p, []);
      groups.get(p).push(m.id);
    }
    const steps = [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([p, ids]) => ({ phase: p < 0 ? 'prerequisite' : this.taxonomy.phases[p] || 'other', skills: ids, parallel: ids.length > 1 }));
    const mode = skills.length === 1 ? 'single' : steps.length === 1 ? 'parallel' : steps.some((s) => s.parallel) ? 'hybrid' : 'sequential';
    return { mode, steps };
  }
}
