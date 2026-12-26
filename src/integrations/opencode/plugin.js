/**
 * Infaix Skills plugin for OpenCode.
 *
 * V2 hosts (OpenCode 2.x) call default.setup(ctx): skills are registered
 * natively through ctx.skill.transform, so OpenCode's own `skill` tool lists
 * and loads them. V1 hosts call the named/`server` export: skills are added
 * through the config hook and the router is exposed as custom tools.
 *
 * Options (opencode.json: ["<plugin>", { ... }]):
 *   exposure: "router" (default) registers only the infaix-router skill so the
 *             native skill list stays tiny; the router selects everything else.
 *             "installed" registers every approved installed skill natively.
 *   root:     registry root (defaults to this repository).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEcosystem } from '../../index.js';
import { parseFrontmatter } from '../../core/frontmatter.js';
import { recordRouteGap } from '../../discovery/gap.js';
import { evaluateSkill, renderReport } from '../../evaluator/evaluator.js';
import { scanFiles, scanSkillDir } from '../../security/scanner.js';
import { extractCapabilities } from '../../router/capabilities.js';
import { detectProject } from '../../core/project.js';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../cli.js');
const ROUTABLE_COLLECTIONS = ['official', 'third-party', 'community'];
const ROUTER_SKILL = 'infaix-router';
const SESSION_CACHE_MAX = 256;

const log = (...a) => console.error('[infaix-skills]', ...a);

function nativeSkills(eco, exposure) {
  const records = eco.registry
    .all()
    .filter((s) => ROUTABLE_COLLECTIONS.includes(s.collection))
    .filter((s) => exposure === 'installed' || s.id === ROUTER_SKILL);
  return records.map((s) => {
    const file = path.join(eco.root, s.path, 'SKILL.md');
    const { body } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
    // The router skill tells the agent how to reach the CLI on hosts without plugin tools.
    const content = (s.id === ROUTER_SKILL ? body.replaceAll('{{INFAIX_CLI}}', () => `node "${CLI}"`) : body).trim();
    return { id: s.id, name: s.name, description: s.description, path: file, content };
  });
}

// One registry per session so Level 2 de-duplication is session-scoped.
function sessionScoped(root) {
  const sessions = new Map();
  return (sessionID = 'default', projectDir) => {
    if (!sessions.has(sessionID)) {
      if (sessions.size >= SESSION_CACHE_MAX) sessions.delete(sessions.keys().next().value);
      sessions.set(sessionID, createEcosystem({ root, projectDir }));
    }
    return sessions.get(sessionID);
  };
}

async function buildTools(root) {
  let tool;
  try {
    ({ tool } = await import('@opencode-ai/plugin'));
  } catch {
    log('@opencode-ai/plugin not resolvable; custom tools disabled, CLI remains available');
    return {};
  }
  const z = tool.schema;
  const ecoFor = sessionScoped(root);

  return {
    infaix_route: tool({
      description:
        'Select the minimal set of skills for a task (or decide none are needed). Returns skill ids, reasons and a plan; does not load instructions unless load=true.',
      args: {
        task: z.string().describe('The task to route'),
        load: z.boolean().optional().describe('Also return full instructions of selected skills'),
        select: z.array(z.string()).optional().describe('Skills the user explicitly asked for'),
        disable: z.array(z.string()).optional().describe('Skills the user explicitly disabled'),
      },
      async execute(args, ctx) {
        const eco = ecoFor(ctx.sessionID, ctx.directory);
        const r = await eco.router.route(args.task, { projectDir: ctx.directory, load: args.load, userSelected: args.select, disabled: args.disable, external: 'auto' });
        recordRouteGap(eco.root, args.task, r);
        return { title: `route: ${r.decision}`, output: JSON.stringify({ ...r, loaded: undefined }, null, 1) + (r.loaded ? `\n\n${r.loaded.map((l) => `===== ${l.id} =====\n${l.error ? `(not loaded: ${l.error})` : (l.content ?? '(already loaded)')}`).join('\n\n')}` : ''), metadata: { tokens: r.tokens } };
      },
    }),
    infaix_search: tool({
      description: 'Search installed, local and external skill metadata. Returns one line per skill (no instructions).',
      args: { query: z.string(), external: z.enum(['auto', 'never', 'always']).optional() },
      async execute(args, ctx) {
        const r = await ecoFor(ctx.sessionID, ctx.directory).discovery.search(args.query, { external: args.external || 'auto' });
        return r.results.map((x) => `${x.id} [${x.tier}${x.installed ? `/${x.trust}` : ''}] ${(x.description || '').slice(0, 160)}`).join('\n') || 'no matches';
      },
    }),
    infaix_load: tool({
      description: 'Load the full instructions of a selected installed skill, or one named reference. Already-loaded content is not repeated.',
      args: { id: z.string(), reference: z.string().optional() },
      async execute(args, ctx) {
        // The loader enforces quarantine, revocation and project pins; the registry alone does not.
        let r;
        try {
          r = ecoFor(ctx.sessionID, ctx.directory).loader.load(args.id, { ref: args.reference });
        } catch (err) {
          return `Cannot load ${args.id}: ${err.message}`;
        }
        if (r.alreadyLoaded) return `${args.id}${args.reference ? `/${args.reference}` : ''} is already loaded in this session.`;
        return r.content ?? JSON.stringify(r);
      },
    }),
    infaix_evaluate: tool({
      description: 'Evaluate an installed skill or a catalogue/GitHub skill for the current task. Inspection only; never installs or runs anything.',
      args: { target: z.string(), task: z.string() },
      async execute(args, ctx) {
        const eco = ecoFor(ctx.sessionID, ctx.directory);
        const meta = eco.registry.get(args.target) || eco.discovery.catalog().find((c) => c.id === args.target);
        if (!meta) return `Unknown skill "${args.target}". Use the CLI \`inspect\` command for arbitrary GitHub paths.`;
        let files;
        if (!meta.installed && meta.source?.type === 'github') files = (await eco.discovery.github.fetchSkillFiles(meta.source.repo, meta.source.ref, meta.source.path)).files;
        const security = meta.installed && meta.path ? scanSkillDir(path.join(eco.root, meta.path)) : files ? scanFiles(files) : undefined;
        const ev = evaluateSkill(meta, { requiredCaps: extractCapabilities(args.task).map((c) => c.id), project: detectProject(ctx.directory), files, security, installedIds: new Set(eco.registry.all().map((s) => s.id)) });
        return renderReport(ev, meta);
      },
    }),
    infaix_generate: tool({
      description: 'Generate a new experimental skill for a recurring capability that no existing skill covers. Searches first; refuses duplicates and one-off tasks. Output needs human approval.',
      args: { need: z.string(), name: z.string().optional(), oneOff: z.boolean().optional() },
      async execute(args, ctx) {
        await ctx.ask({ permission: 'edit', patterns: ['skills/experimental/**'], always: [], metadata: { action: 'generate skill', need: args.need } });
        const r = await ecoFor(ctx.sessionID, ctx.directory).generator.generate(args.need, { name: args.name, oneOff: args.oneOff });
        return JSON.stringify(r, null, 1);
      },
    }),
    infaix_bench: tool({
      description: 'Score recorded with-skill and without-skill runs. Does not call a model, install skills or rewrite them.',
      args: {
        payload: z.string().describe('JSON object { skill, suite, runs } as used by `bench import`'),
      },
      async execute(args, ctx) {
        const data = JSON.parse(args.payload);
        if (!Array.isArray(data?.runs)) return 'payload.runs must be an array of recorded runs';
        const result = ecoFor(ctx.sessionID, ctx.directory).benchmark.analyseRuns(data.runs, {
          skill: data.skill || null,
          suite: data.suite || 'imported',
        });
        return JSON.stringify(result, null, 1);
      },
    }),
    infaix_feedback: tool({
      description: 'Record how useful the selected skills were after finishing a task. Improves future routing; never edits skills.',
      args: {
        task: z.string(),
        skills: z.array(z.string()),
        succeeded: z.boolean().optional().describe('Omit unless the result was verified'),
        useful: z.boolean().optional(),
        testsPassed: z.boolean().optional(),
        unnecessary: z.array(z.string()).optional(),
        betterAlternative: z.string().optional(),
      },
      async execute(args, ctx) {
        const eco = ecoFor(ctx.sessionID, ctx.directory);
        eco.feedback.record({ ...args, unnecessaryContext: args.unnecessary, tokens: eco.ledger.summary() });
        return args.succeeded === undefined ? 'recorded with unknown outcome (does not affect ranking)' : 'recorded';
      },
    }),
  };
}

export const InfaixSkillsPlugin = async ({ directory } = {}, options = {}) => {
  const exposure = options.exposure || 'router';
  const eco = createEcosystem({ root: options.root, projectDir: directory });
  return {
    config: async (config) => {
      // V2-shaped configs are handled by setup().
      if (Array.isArray(config.skills)) return;
      config.skills ||= {};
      config.skills.paths ||= [];
      const dirs = exposure === 'installed' ? ROUTABLE_COLLECTIONS.map((c) => path.join(eco.root, 'skills', c)) : [];
      for (const d of dirs) if (fs.existsSync(d) && !config.skills.paths.includes(d)) config.skills.paths.push(d);
    },
    tool: await buildTools(options.root),
  };
};

async function setup(ctx) {
  if (!ctx?.skill || typeof ctx.skill.transform !== 'function') return;
  const options = ctx.options || {};
  try {
    const eco = createEcosystem({ root: options.root });
    const skills = nativeSkills(eco, options.exposure || 'router');
    await ctx.skill.transform((draft) => {
      for (const skill of skills) {
        // A throw escaping the callback disables the whole plugin, so contain it per skill.
        try {
          if (typeof draft.add === 'function') draft.add(skill);
          else if (typeof draft.source === 'function') draft.source({ type: 'embedded', skill: { name: skill.name, description: skill.description, location: skill.path, content: skill.content } });
        } catch (err) {
          log(`skill "${skill.id}" rejected by host:`, err?.message || err);
        }
      }
    });
  } catch (err) {
    log('skill registration failed:', err?.message || err);
  }
}

// V1 hosts treat every named export as a plugin function, so keep InfaixSkillsPlugin the only one.
export default { id: 'infaix-skills', server: InfaixSkillsPlugin, setup };
