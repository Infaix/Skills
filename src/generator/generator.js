import fs from 'node:fs';
import path from 'node:path';
import { stringifyFrontmatter } from '../core/frontmatter.js';
import { CATEGORIES } from '../core/schema.js';
import { jaccard, tokenize } from '../core/text.js';
import { evaluateSkill } from '../evaluator/evaluator.js';
import { scanSkillDir } from '../security/scanner.js';
import { extractCapabilities, inferCategory } from '../router/capabilities.js';

const DUPLICATE_THRESHOLD = 0.55;
const EXISTING_COVERAGE = 0.6;

const slugFrom = (text) =>
  tokenize(text)
    .slice(0, 4)
    .join('-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'generated-skill';

export class SkillGenerator {
  constructor({ registry, discovery, router }) {
    this.registry = registry;
    this.discovery = discovery;
    this.router = router;
  }

  /**
   * opts: { name, description, category, procedure: string[], whenNotToUse: string[],
   *         oneOff, force, external, license, scripts: {name: content}, routingExamples, llm }
   * `llm(prompt) => Promise<string>` may supply the procedure; without it the
   * generated SKILL.md contains explicit TODO markers and evaluates as a draft.
   */
  async generate(need, opts = {}) {
    const { oneOff = false, force = false, external = 'auto' } = opts;
    if (oneOff) {
      return { status: 'skipped', reason: 'One-off task: complete it directly. Skills are for recurring capabilities.' };
    }

    if (!String(need || '').trim()) return { status: 'error', reason: 'generate needs a description of the capability' };

    const caps = extractCapabilities(`${need} ${opts.description || ''}`).map((c) => c.id);

    // Search again before creating anything.
    const found = await this.discovery.search(need, { tiers: ['installed', 'local', 'catalog', 'skills.sh', 'github'], limit: 5, capabilities: caps, external, exhaustive: true });
    const strong = found.results.filter((r) => r.coverage >= EXISTING_COVERAGE);
    const installedCovering = this.registry.all().filter((s) => caps.length && caps.every((c) => s.capabilities.includes(c)));
    if (!force && (installedCovering.length || strong.length)) {
      const partial = strong.find((r) => r.installed);
      return {
        status: 'existing',
        recommendation: installedCovering.length ? 'use' : partial ? 'extend' : 'evaluate-external',
        candidates: [...installedCovering.map((s) => ({ id: s.id, tier: 'installed', description: s.description })), ...strong.map((r) => ({ id: r.id, tier: r.tier, description: r.description }))].slice(0, 5),
        reason: installedCovering.length
          ? 'An installed skill already covers the required capabilities.'
          : partial
            ? `"${partial.id}" partially matches; fork it with \`infaix-skills fork ${partial.id}\` and extend it rather than duplicating.`
            : 'Matching external skills exist; evaluate and install one instead of generating.',
      };
    }

    // A name with no usable characters must not become an empty id, which would write into the collection root.
    const named = typeof opts.name === 'string' ? opts.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '';
    const id = named || slugFrom(need);
    if (this.registry.get(id)) return { status: 'error', reason: `A skill named "${id}" already exists` };

    // One line: a newline would break the frontmatter value and the markdown list below.
    const description = String(opts.description || `Use when ${need.replace(/\.$/, '')}. Provides a repeatable procedure with validation steps.`).replace(/\s+/g, ' ').trim().slice(0, 1024);
    const category = CATEGORIES.includes(opts.category) ? opts.category : inferCategory({ capabilities: caps, name: id, description });

    // Duplication check against everything we know about, not just installed.
    const descTokens = tokenize(description);
    const duplicates = [...this.registry.all(), ...this.discovery.catalog()]
      .map((s) => ({ id: s.id, similarity: jaccard(descTokens, tokenize(s.description || '')) }))
      .filter((d) => d.similarity >= DUPLICATE_THRESHOLD)
      .sort((a, b) => b.similarity - a.similarity);
    if (duplicates.length && !force) {
      return { status: 'duplicate', duplicates: duplicates.slice(0, 5), reason: 'Generated description is too similar to existing skills.' };
    }

    let procedure = opts.procedure;
    if (!procedure && opts.llm) {
      const text = await opts.llm(
        `Write a numbered, concrete procedure (5-10 steps) for an AI coding agent skill.\nSkill purpose: ${need}\nInclude a final verification step. Output only the numbered list.`,
      );
      procedure = text.split('\n').map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean);
    }
    const draft = !procedure?.length;
    if (draft) procedure = ['TODO: describe the first concrete action.', 'TODO: describe the core steps.', 'TODO: describe how to verify the result.'];

    const skillMd = [
      stringifyFrontmatter({ name: id, description, license: opts.license || undefined }),
      '',
      `# ${id.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')}`,
      '',
      '## Purpose',
      '',
      need,
      '',
      '## When to use',
      '',
      `- ${description}`,
      '',
      '## When not to use',
      '',
      ...(opts.whenNotToUse?.length ? opts.whenNotToUse : ['One-off changes that base coding ability already handles.']).map((w) => `- ${w}`),
      '',
      '## Procedure',
      '',
      ...procedure.map((s, i) => `${i + 1}. ${s}`),
      '',
      '## Validation',
      '',
      '- Confirm every step above produced the expected artefact or output.',
      '- Run the project test suite or the most specific available check, and report the result.',
      '',
      '## References',
      '',
      '- `references/checklist.md`: review checklist. Load only when verifying the outcome.',
      '',
    ].join('\n');

    const sidecar = {
      id,
      category,
      tags: [...new Set(tokenize(need).slice(0, 6))],
      capabilities: caps,
      platforms: ['opencode', 'generic'],
      dependencies: [],
      conflicts: [],
      version: '0.1.0',
      license: opts.license || null,
      summary: description,
      generated: true,
      draft,
      status: 'pending-approval',
      createdAt: new Date().toISOString(),
      references: { checklist: { file: 'references/checklist.md', when: 'verifying the outcome' } },
      source: { type: 'generated', need },
    };

    const dir = path.join(this.registry.root, 'skills', 'experimental', id);
    // The index keys skills by their declared id, so a folder can be taken while the id looks free.
    if (fs.existsSync(dir)) return { status: 'error', reason: `The folder skills/experimental/${id} already exists` };
    // Reject bad script names before anything is written, so no half-made skill is left behind.
    const badScript = Object.keys(opts.scripts || {}).find((name) => ['', '.', '..'].includes(path.basename(name)));
    if (badScript !== undefined) return { status: 'error', reason: `Invalid script name "${badScript}"` };
    fs.mkdirSync(path.join(dir, 'references'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), skillMd);
    fs.writeFileSync(path.join(dir, 'skill.json'), `${JSON.stringify(sidecar, null, 2)}\n`);
    fs.writeFileSync(
      path.join(dir, 'references', 'checklist.md'),
      `# ${id} checklist\n\n- [ ] Outcome matches the stated purpose\n- [ ] No unrelated files changed\n- [ ] Validation steps executed and reported\n`,
    );
    const routing = opts.routingExamples || { shouldRoute: [need], shouldNotRoute: ['fix a typo in the README'] };
    fs.writeFileSync(path.join(dir, 'tests', 'routing.json'), `${JSON.stringify(routing, null, 2)}\n`);
    // Scripts are written only when explicitly provided and are never executed here.
    for (const [name, content] of Object.entries(opts.scripts || {})) {
      fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'scripts', path.basename(name)), content);
    }

    this.registry.rebuild();
    const meta = this.registry.get(id);
    const scan = scanSkillDir(dir);
    const evaluation = evaluateSkill(meta, { requiredCaps: caps, content: skillMd, security: scan, installedIds: new Set(this.registry.all().map((s) => s.id)) });
    return {
      status: 'pending-approval',
      id,
      path: dir,
      draft,
      capabilities: caps,
      scan: scan.verdict,
      evaluation,
      next: draft
        ? 'Fill in the TODO procedure, run `infaix-skills validate ' + id + '`, then `infaix-skills approve ' + id + '`.'
        : 'Review, run `infaix-skills validate ' + id + '`, then `infaix-skills approve ' + id + '`.',
    };
  }

  // Runs the generated routing tests against the router with experimental skills enabled.
  async validate(id) {
    const meta = this.registry.get(id);
    if (!meta) throw new Error(`Unknown skill "${id}"`);
    const dir = path.join(this.registry.root, meta.path);
    const testsFile = path.join(dir, 'tests', 'routing.json');
    const tests = fs.existsSync(testsFile) ? JSON.parse(fs.readFileSync(testsFile, 'utf8')) : { shouldRoute: [], shouldNotRoute: [] };
    const results = [];
    for (const task of tests.shouldRoute || []) {
      const r = await this.router.route(task, { includeExperimental: true, external: 'never' });
      results.push({ task, expect: 'route', pass: r.selected.some((s) => s.id === id) });
    }
    for (const task of tests.shouldNotRoute || []) {
      const r = await this.router.route(task, { includeExperimental: true, external: 'never' });
      results.push({ task, expect: 'no-route', pass: !r.selected.some((s) => s.id === id) });
    }
    const content = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
    const problems = [];
    if (/TODO:/.test(content)) problems.push('SKILL.md still contains TODO markers');
    const scan = scanSkillDir(dir);
    if (scan.verdict === 'block') problems.push('security scan blocks this skill');
    return { id, pass: results.every((r) => r.pass) && !problems.length, results, problems, scan: scan.verdict };
  }
}
