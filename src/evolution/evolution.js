import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { jaccard, tokenize } from '../core/text.js';
import { readJson, statePaths, writeJson } from '../core/paths.js';
import { scanSkillDir } from '../security/scanner.js';
import { estimateTokens } from '../core/tokens.js';
import { extractCapabilities } from '../router/capabilities.js';

export const EVOLUTION_DEFAULTS = {
  minSupport: 3,
  similarity: 0.4,
  minSuccessRate: 0.6,
  outdatedFailureRate: 0.4,
  maxTokenGrowth: 1.25,
};

const round = (n) => Number(n.toFixed(3));
const ROUTABLE = ['official', 'third-party', 'community'];
const hash = (text) => createHash('sha256').update(text).digest('hex');

/**
 * Leader clustering of execution records by task-token Jaccard similarity.
 * Deterministic and embedding-free, in the spirit of Ultron's threshold
 * clustering, but over execution records rather than embedded memories.
 */
export function clusterExecutions(entries, { similarity = EVOLUTION_DEFAULTS.similarity } = {}) {
  const clusters = [];
  for (const entry of entries) {
    const tokens = tokenize(entry.task || '');
    if (!tokens.length) continue;
    let best = null;
    let bestSim = 0;
    for (const c of clusters) {
      const sim = jaccard(tokens, c.tokens);
      if (sim > bestSim) {
        bestSim = sim;
        best = c;
      }
    }
    if (best && bestSim >= similarity) best.members.push(entry);
    else clusters.push({ tokens, members: [entry] });
  }
  return clusters.map((c, i) => ({ id: `cluster-${i + 1}`, tokens: c.tokens, members: c.members }));
}

function summarise(cluster, minSupport) {
  // Callers pass known outcomes only.
  const runs = cluster.members.length;
  const successes = cluster.members.filter((m) => m.succeeded === true).length;
  const skillCounts = {};
  for (const m of cluster.members) for (const s of m.skills || []) skillCounts[s] = (skillCounts[s] || 0) + 1;
  const common = Object.entries(skillCounts)
    .filter(([, n]) => n / runs >= 0.5)
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);
  const representatives = [...new Set(cluster.members.map((m) => m.task))].slice(0, 5);
  const sequences = {};
  for (const m of cluster.members) {
    if (!m.succeeded || !(m.toolSequence || []).length) continue;
    const key = m.toolSequence.join('>');
    sequences[key] = (sequences[key] || 0) + 1;
  }
  const recurring = Object.entries(sequences)
    .filter(([, n]) => n >= minSupport)
    .sort((a, b) => b[1] - a[1])
    .map(([seq, n]) => ({ sequence: seq.split('>'), runs: n }));
  return { runs, successes, successRate: round(successes / runs), skills: common, representatives, recurringSequences: recurring };
}

/**
 * Optional skill evolution. Observes execution records, clusters recurring
 * patterns and proposes candidate skills or improvement forks. Candidates are
 * always drafts in the experimental collection: nothing is benchmarked,
 * approved or published without explicit commands, and trusted skills are
 * never modified in place.
 */
export class SkillEvolution {
  constructor({ registry, feedback, generator, manager, config = {} }) {
    this.registry = registry;
    this.feedback = feedback;
    this.generator = generator;
    this.manager = manager;
    this.config = { ...EVOLUTION_DEFAULTS, ...config };
    this.file = path.join(statePaths(registry.root).base, 'evolution.json');
  }

  candidates() {
    return readJson(this.file, { candidates: [] }).candidates;
  }

  save(candidates) {
    writeJson(this.file, { version: 1, updatedAt: new Date().toISOString(), candidates });
  }

  /** Steps 1-5: observe, cluster, compare with existing skills, find gaps. */
  observe() {
    const known = this.feedback.entries().filter((e) => typeof e.succeeded === 'boolean');
    const clusters = clusterExecutions(known, this.config)
      .map((c) => ({ id: c.id, ...summarise(c, this.config.minSupport) }))
      .filter((c) => c.runs >= this.config.minSupport);

    const findings = [];
    for (const c of clusters) {
      const base = { cluster: c.id, runs: c.runs, successRate: c.successRate, tasks: c.representatives };
      if (!c.skills.length && c.successRate >= this.config.minSuccessRate) {
        // Compare against existing skills before calling anything a gap: if
        // an installed skill covers the tasks, the fix is routing, not a new skill.
        const caps = [...new Set(c.representatives.flatMap((t) => extractCapabilities(t).map((x) => x.id)))];
        const covering = caps.length ? this.registry.all().filter((s) => ROUTABLE.includes(s.collection) && caps.every((id) => (s.capabilities || []).includes(id))) : [];
        if (covering.length) {
          findings.push({ ...base, type: 'routing-miss', capabilities: caps, skills: covering.map((s) => s.id), reason: 'Installed skills cover these recurring tasks but were not used; review routing rather than generating a skill.' });
        } else {
          findings.push({ ...base, type: 'gap', capabilities: caps, reason: 'Recurring successful tasks were completed without any skill, and no installed skill covers them.' });
        }
      } else if (c.skills.length && 1 - c.successRate >= this.config.outdatedFailureRate) {
        for (const id of c.skills) {
          findings.push({ ...base, type: 'outdated', skill: id, reason: `${id} was used in ${c.runs} similar tasks with a ${Math.round(c.successRate * 100)}% success rate.` });
        }
      } else if (c.skills.length > 1 && c.successRate >= 0.8) {
        findings.push({ ...base, type: 'sequence', skills: c.skills, reason: 'These skills succeed together repeatedly; consider a workflow rather than a new skill.' });
      }
      if (c.recurringSequences.length) {
        findings.push({ ...base, type: 'tool-sequence', sequences: c.recurringSequences, reason: 'A tool sequence recurred in successful runs (OpenJarvis-style discovery); review before turning it into a skill.' });
      }
    }
    return { executions: this.feedback.entries().length, clusters, findings };
  }

  /**
   * Steps 6-7: generate drafts for gaps and improvement forks for outdated
   * skills. Requires explicit opt-in; drafts stay experimental.
   */
  async propose({ enabled = false, llm } = {}) {
    if (!enabled) return { status: 'disabled', reason: 'Evolution is optional. Re-run with --enable to create candidate drafts.' };
    const report = this.observe();
    const existing = this.candidates();
    const created = [];
    for (const f of report.findings) {
      if (f.type === 'gap') {
        const need = f.tasks[0];
        if (existing.some((c) => c.need === need && c.status !== 'rejected')) continue;
        const result = await this.generator.generate(need, {
          external: 'never',
          llm,
          routingExamples: { shouldRoute: f.tasks, shouldNotRoute: ['fix a typo in the README'] },
        });
        const candidate = {
          id: `evo-${existing.length + created.length + 1}`,
          kind: 'new-skill',
          need,
          evidence: { cluster: f.cluster, runs: f.runs, successRate: f.successRate, tasks: f.tasks },
          skillId: result.id || null,
          generatorStatus: result.status,
          status: result.status === 'pending-approval' ? 'draft' : 'no-candidate',
          note: result.reason || null,
          createdAt: new Date().toISOString(),
        };
        created.push(candidate);
        this.save([...existing, ...created]);
      } else if (f.type === 'outdated') {
        if (existing.some((c) => c.kind === 'improvement' && c.baseSkill === f.skill && !['rejected', 'published'].includes(c.status))) continue;
        if (!this.registry.get(f.skill)) continue;
        const forkId = `${f.skill}-evo${existing.filter((c) => c.baseSkill === f.skill).length + created.filter((c) => c.baseSkill === f.skill).length + 1}`;
        this.manager.fork(f.skill, forkId);
        const dir = path.join(this.registry.root, 'skills', 'experimental', forkId);
        const meta = readJson(path.join(dir, 'skill.json'), {});
        writeJson(path.join(dir, 'skill.json'), {
          ...meta,
          evolution: { baseSkill: f.skill, baseVersion: meta.source?.forkedFrom?.version, evidence: { cluster: f.cluster, runs: f.runs, successRate: f.successRate } },
        });
        fs.appendFileSync(path.join(dir, 'SKILL.md'), `\nTODO: address the recorded failures of ${f.skill}, then delete this line.\n`);
        fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
        if (!fs.existsSync(path.join(dir, 'tests', 'routing.json'))) {
          fs.writeFileSync(path.join(dir, 'tests', 'routing.json'), `${JSON.stringify({ shouldRoute: f.tasks, shouldNotRoute: [] }, null, 2)}\n`);
        }
        this.registry.rebuild();
        created.push({
          id: `evo-${existing.length + created.length + 1}`,
          kind: 'improvement',
          baseSkill: f.skill,
          need: f.tasks[0],
          evidence: { cluster: f.cluster, runs: f.runs, successRate: f.successRate, tasks: f.tasks },
          skillId: forkId,
          status: 'draft',
          createdAt: new Date().toISOString(),
        });
        this.save([...existing, ...created]);
      }
    }
    this.save([...existing, ...created]);
    return { status: 'proposed', created, findings: report.findings };
  }

  candidateDir(candidate) {
    const meta = this.registry.get(candidate.skillId);
    return meta ? path.join(this.registry.root, meta.path) : null;
  }

  /**
   * Static benchmark of a candidate: routing tests, TODO markers, security
   * scan, and for improvements a token comparison with the base skill.
   * Execution benchmarks are attached separately from recorded runs.
   */
  async validate(candidateId) {
    const all = this.candidates();
    const c = all.find((x) => x.id === candidateId);
    if (!c?.skillId) throw new Error(`Candidate "${candidateId}" has no draft skill`);
    this.registry.rebuild();
    const dir = this.candidateDir(c);
    if (!dir) throw new Error(`Draft skill "${c.skillId}" is missing`);

    const routing = await this.generator.validate(c.skillId);
    const content = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
    const checks = [
      { name: 'routing-tests', pass: routing.pass && routing.results.length > 0, detail: routing.problems.join('; ') || `${routing.results.length} cases` },
      { name: 'no-todo', pass: !/TODO/.test(content), detail: /TODO/.test(content) ? 'draft still contains TODO markers' : '' },
      { name: 'security', pass: scanSkillDir(dir).verdict !== 'block', detail: scanSkillDir(dir).verdict },
    ];
    if (c.kind === 'improvement') {
      const base = this.registry.get(c.baseSkill);
      const baseTokens = base?.contextTokens?.full ?? 0;
      const newTokens = estimateTokens(content);
      checks.push({ name: 'token-growth', pass: !baseTokens || newTokens <= baseTokens * this.config.maxTokenGrowth, detail: `${newTokens} vs base ${baseTokens}` });
    }
    c.validation = { at: new Date().toISOString(), pass: checks.every((k) => k.pass), checks, contentHash: hash(content) };
    if (c.validation.pass && c.status === 'draft') c.status = 'validated';
    this.save(all);
    return c.validation;
  }

  /** Records an execution benchmark outcome for a candidate (see SkillBenchmark). */
  recordBenchmark(candidateId, comparison) {
    const all = this.candidates();
    const c = all.find((x) => x.id === candidateId);
    if (!c) throw new Error(`Unknown candidate "${candidateId}"`);
    c.benchmark = { at: new Date().toISOString(), ...comparison };
    this.save(all);
    return c.benchmark;
  }

  /**
   * Step 9-10: approval gate. Requires static validation, a conclusive
   * execution benchmark that is not worse than the baseline, and explicit
   * human approval. Publishing then goes through the manager's normal
   * approve path, which rescans and checks the licence.
   */
  approve(candidateId, { by, benchmark } = {}) {
    const all = this.candidates();
    const c = all.find((x) => x.id === candidateId);
    if (!c) throw new Error(`Unknown candidate "${candidateId}"`);
    if (!by) throw new Error('Approval requires --by <name>');
    if (!c.validation?.pass) throw new Error(`Candidate "${candidateId}" has not passed static validation`);
    if (['rejected', 'published'].includes(c.status)) throw new Error(`Candidate "${candidateId}" is already ${c.status}`);
    this.registry.rebuild();
    const dir = this.candidateDir(c);
    if (c.validation.contentHash && dir && hash(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8')) !== c.validation.contentHash) {
      throw new Error(`Candidate "${candidateId}" changed since validation; validate it again`);
    }
    const bench = benchmark || c.benchmark;
    if (!bench || bench.verdict === 'inconclusive') throw new Error(`Candidate "${candidateId}" needs a conclusive execution benchmark before approval`);
    if (!['better', 'neutral', 'no-benefit-costly', 'worse'].includes(bench.verdict)) throw new Error(`Candidate "${candidateId}" needs a conclusive execution benchmark before approval`);
    if (bench.verdict === 'worse') throw new Error(`Candidate "${candidateId}" benchmarked worse than the baseline; not approved`);
    const published = this.manager.approve(c.skillId, { by });
    c.status = 'published';
    c.approvedBy = by;
    c.publishedAt = new Date().toISOString();
    this.save(all);
    return { candidate: c.id, published };
  }

  reject(candidateId, reason) {
    const all = this.candidates();
    const c = all.find((x) => x.id === candidateId);
    if (!c) throw new Error(`Unknown candidate "${candidateId}"`);
    c.status = 'rejected';
    c.rejectionReason = reason || null;
    this.save(all);
    return c;
  }
}
