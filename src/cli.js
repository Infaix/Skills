#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createEcosystem } from './index.js';
import { renderLevel0 } from './registry/registry.js';
import { evaluateSkill, renderReport } from './evaluator/evaluator.js';
import { scanSkillDir } from './security/scanner.js';
import { classifyTree } from './discovery/sources/github.js';
import { refreshCatalog } from './discovery/catalog.js';
import { parseSpec } from './manager/manager.js';
import { listWorkflows, loadWorkflow, planWorkflow } from './workflows/engine.js';
import { extractCapabilities } from './router/capabilities.js';
import { detectProject } from './core/project.js';
import { installOpenCode, openCodeStatus } from './integrations/opencode/install.js';

const HELP = `infaix-skills <command> [options]

Discovery and routing
  route <task>            Select the skills a task needs (--load, --select a,b, --disable a,b,
                          --experimental, --external auto|never|always, --budget N, --json)
  search <query>          Tiered metadata search (--external, --limit N, --category C, --json)
  list                    Level 0 listing of routable skills (--category C, --all)
  show <id>               Level 1 summary
  load <id>               Level 2 instructions (--ref name to load one reference)
  capabilities <text>     Show capabilities detected in a task

Evaluation and security
  evaluate <id|spec>      Evaluation report (--task "...")
  inspect <spec>          Fetch, scan and evaluate a remote skill without installing
  classify <owner/repo>   Identify resource kinds in a repository (skills, plugins, agents, ...)
  scan <id|dir>           Static security scan

Management
  install <spec>          Install into quarantine (--collection, --as name)
  approve <id>            Promote after review (--to collection, --accept-licence)
  uninstall | update | pin | unpin | rollback [--version v] | fork <id> [newId] | export <id> <dir>

Generation
  generate <need>         Generate a skill if nothing suitable exists (--name, --category, --one-off, --force)
  validate [id]           Validate the registry, or a generated skill's routing tests

Execution feedback
  feedback                Record an outcome (--task, --skills a,b, --success, --useful, --followed,
                          --tests-passed, --unnecessary a,b, --better id, --tools a,b, --notes)
  stats                   Feedback statistics and review queue

Benchmarking, health and evolution
  bench suite <file>      Run a live A/B benchmark: needs a runner module (--runner m.mjs,
                          --skill id, --repetitions N)
  bench import <file>     Score recorded runs ({ skill, runs: [...] })
  health                  Label skills effective/redundant/outdated/expensive/incompatible/...
  evolve observe          Cluster execution records and report gaps and outdated skills
  evolve propose          Create candidate drafts (--enable required)
  evolve list | validate <id> | benchmark <id> --runs <file> | approve <id> --by <name> | reject <id>

Workflows
  workflow list | workflow plan <id> <task>

Maintenance
  index                   Rebuild registry/index.json
  catalog refresh [repo]  Harvest external skill metadata
  opencode install        Register with OpenCode (--scope project|global, --dir path)
  opencode status

Global: --root <dir> (registry root), --project <dir>, --offline, --json`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [key, inline] = a.slice(2).split('=');
      const next = argv[i + 1];
      if (inline !== undefined) args[key] = inline;
      else if (next !== undefined && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else args[key] = true;
    } else args._.push(a);
  }
  return args;
}

const list = (v) => (v && v !== true ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : []);
const bool = (v) => (v === undefined ? undefined : v === true || v === 'true' || v === 'yes');

function out(data, json, text) {
  if (json) console.log(JSON.stringify(data, null, 2));
  else console.log(typeof text === 'function' ? text(data) : text ?? data);
}

function renderRoute(r) {
  const lines = [`Decision: ${r.decision} - ${r.reason}`];
  if (r.capabilities.length) lines.push(`Capabilities: ${r.capabilities.map((c) => `${c.id}(${c.evidence.join('/')})`).join(', ')}`);
  for (const s of r.selected) lines.push(`  + ${s.id}  [${s.reason}] score=${s.score ?? '-'} ~${s.tokens} tokens`);
  if (r.plan.steps.length) lines.push(`Plan (${r.plan.mode}): ${r.plan.steps.map((s) => `${s.phase}[${s.skills.join(s.parallel ? ' || ' : ', ')}]`).join(' -> ')}`);
  if (r.dependencies.some((d) => d.missing)) lines.push(`Missing dependencies: ${r.dependencies.filter((d) => d.missing).map((d) => `${d.dependency} (for ${d.skill})`).join(', ')}`);
  if (r.conflicts.length) lines.push(`Conflicts: ${r.conflicts.map((c) => `${c.between.join(' x ')} -> ${c.resolution}`).join('; ')}`);
  if (r.uncovered.length) lines.push(`Uncovered: ${r.uncovered.join(', ')}`);
  for (const s of r.suggestions.external) lines.push(`  ? ${s.id} (${s.tier}) ${s.description || ''} -> ${s.action}`);
  if (r.suggestions.generate) lines.push(`  ! ${r.suggestions.generate.action}`);
  lines.push(`Tokens: discovery ${r.tokens.discovery}, selection ${r.tokens.selection}, loaded ${r.tokens.loaded}, skills to load ~${r.tokens.estimatedExecution}`);
  if (r.loaded) for (const l of r.loaded) lines.push('', `===== ${l.id} =====`, l.alreadyLoaded ? '(already loaded this session)' : l.content);
  return lines.join('\n');
}

async function resolveCandidate(eco, target) {
  const installed = eco.registry.get(target);
  if (installed) {
    const dir = path.join(eco.root, installed.path);
    return { meta: installed, content: fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), dir };
  }
  const spec = parseSpec(target, eco.discovery.catalog());
  if (spec.type === 'local') {
    const { readSkillMeta } = await import('./registry/indexer.js');
    return { meta: readSkillMeta(spec.path), content: fs.readFileSync(path.join(spec.path, 'SKILL.md'), 'utf8'), dir: spec.path };
  }
  const { files, ref } = await eco.discovery.github.fetchSkillFiles(spec.repo, spec.ref, spec.path);
  const size = files['SKILL.md']?.length || 0;
  const meta = spec.catalogEntry || (await eco.discovery.github.skillMeta(spec.repo, ref, `${spec.path}/SKILL.md`, { size }));
  return { meta, files };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const [cmd, ...rest] = args._;
  const json = Boolean(args.json);
  if (!cmd || args.help || cmd === 'help') return console.log(HELP);

  const projectDir = path.resolve(args.project || process.cwd());
  const eco = createEcosystem({ root: args.root, projectDir, offline: Boolean(args.offline) });
  const { registry, discovery, router, generator, manager, feedback } = eco;

  switch (cmd) {
    case 'route': {
      const task = rest.join(' ');
      if (!task) throw new Error('route needs a task description');
      const r = await router.route(task, {
        projectDir,
        load: Boolean(args.load),
        userSelected: list(args.select),
        disabled: list(args.disable),
        includeExperimental: Boolean(args.experimental),
        external: args.external || 'auto',
        budgetTokens: args.budget ? Number(args.budget) : undefined,
      });
      return out(r, json, renderRoute);
    }
    case 'search': {
      const r = await discovery.search(rest.join(' '), { limit: Number(args.limit || 10), external: args.external || 'auto', category: args.category, exhaustive: Boolean(args.exhaustive) });
      return out(r, json, (d) =>
        [
          ...d.results.map((x) => `${x.id} [${x.tier}${x.installed ? `/${x.trust}` : ''}] ${(x.description || '').slice(0, 140)}${x.installs ? ` (${x.installs} installs)` : ''}`),
          `-- tiers: ${d.tiers.map((t) => `${t.tier}:${t.skipped ? `skipped(${t.skipped})` : t.error ? `error(${t.error})` : t.hits}`).join(', ')}; external requests: ${d.externalRequests}; ~${d.tokens} tokens`,
        ].join('\n'),
      );
    }
    case 'list': {
      const records = args.all ? registry.all() : registry.list({ category: args.category });
      return out(registry.level0(records), json, (d) => renderLevel0(d));
    }
    case 'show':
      return out(registry.summary(rest[0]), true);
    case 'load': {
      const r = eco.loader.load(rest[0], { ref: args.ref });
      return out(r, json, (d) => d.content || JSON.stringify(d, null, 2));
    }
    case 'capabilities':
      return out(extractCapabilities(rest.join(' ')), true);
    case 'evaluate':
    case 'inspect': {
      const target = rest[0];
      const c = await resolveCandidate(eco, target);
      const task = args.task || c.meta.description;
      const requiredCaps = extractCapabilities(task).map((x) => x.id);
      const ev = evaluateSkill(c.meta, {
        requiredCaps,
        project: detectProject(projectDir),
        installedIds: new Set(registry.all().map((s) => s.id)),
        content: c.content,
        files: c.files,
        feedback: feedback.forSkill(c.meta.id),
      });
      if (c.dir && !c.files) ev.security = (({ verdict, findings }) => ({ verdict, findings: findings.slice(0, 10) }))(scanSkillDir(c.dir));
      const extra = c.files ? { files: Object.keys(c.files), scripts: Object.keys(c.files).filter((f) => /\.(sh|ps1|py|js|mjs|cjs|ts|bat|cmd)$/.test(f)) } : {};
      return out({ ...ev, ...extra }, json, (d) => `${renderReport(d, c.meta)}${extra.files ? `\nFiles: ${extra.files.join(', ')}\nScripts (not executed): ${extra.scripts.join(', ') || 'none'}` : ''}`);
    }
    case 'classify': {
      const t = await discovery.github.tree(rest[0]);
      const kinds = classifyTree(t.entries.map((e) => e.path));
      return out(kinds, json, (k) => Object.entries(k).map(([kind, v]) => `${kind.padEnd(13)} ${String(v.count).padStart(4)}  ${v.sample.slice(0, 3).join(', ')}`).join('\n'));
    }
    case 'scan': {
      const meta = registry.get(rest[0]);
      const dir = meta ? path.join(eco.root, meta.path) : path.resolve(rest[0]);
      return out(scanSkillDir(dir), true);
    }
    case 'install':
      return out(await manager.install(rest[0], { collection: args.collection, as: args.as, catalog: discovery.catalog(), force: Boolean(args.force) }), true);
    case 'approve':
      return out(manager.approve(rest[0], { to: args.to, acceptLicence: Boolean(args['accept-licence']) }), true);
    case 'uninstall':
      return out(manager.uninstall(rest[0]), true);
    case 'update':
      return out(await manager.update(rest[0], { ref: args.ref, force: Boolean(args.force) }), true);
    case 'pin':
    case 'unpin':
      return out(manager.pin(rest[0], cmd === 'pin'), true);
    case 'rollback':
      return out(manager.rollback(rest[0], { version: args.version }), true);
    case 'fork':
      return out(manager.fork(rest[0], rest[1]), true);
    case 'export':
      return out(manager.export(rest[0], rest[1] || '.'), true);
    case 'generate':
      return out(
        await generator.generate(rest.join(' '), { name: args.name, category: args.category, description: args.description, oneOff: Boolean(args['one-off']), force: Boolean(args.force), external: args.external || 'auto', license: args.license }),
        true,
      );
    case 'validate': {
      if (rest[0]) return out(await generator.validate(rest[0]), true);
      const index = registry.rebuild({ write: false });
      const bad = index.problems.filter((p) => p.errors.length);
      out({ skills: index.count, problems: index.problems }, json, () => [`${index.count} skills indexed`, ...index.problems.map((p) => `${p.errors.length ? 'ERROR' : 'warn '} ${p.id}: ${[...p.errors, ...p.warnings].join('; ')}`)].join('\n'));
      if (bad.length) process.exitCode = 1;
      return;
    }
    case 'feedback':
      return out(
        feedback.record({
          task: args.task,
          skills: list(args.skills),
          succeeded: bool(args.success) ?? false,
          useful: bool(args.useful) ?? null,
          followed: bool(args.followed) ?? null,
          testsPassed: bool(args['tests-passed']) ?? null,
          unnecessaryContext: list(args.unnecessary),
          conflicts: list(args.conflicts),
          betterAlternative: args.better,
          toolSequence: list(args.tools),
          notes: args.notes,
        }),
        true,
      );
    case 'health': {
      const project = detectProject(projectDir);
      return out(eco.health.report({ projectTraits: project.traits }), json, (d) =>
        [...d.skills.filter((s) => !s.labels.every((l) => l === 'unproven' || l === 'neutral')).map((s) => `${s.id}: ${s.labels.join(', ')}${s.reasons.length ? ` (${s.reasons.join('; ')})` : ''}`), `Summary: ${JSON.stringify(d.summary)}`].join('\n'),
      );
    }
    case 'bench': {
      if (rest[0] === 'import') {
        const data = JSON.parse(fs.readFileSync(path.resolve(rest[1]), 'utf8'));
        return out(eco.benchmark.analyseRuns(data.runs, { skill: data.skill || null, suite: data.suite || 'imported' }), true);
      }
      if (rest[0] === 'suite') {
        if (!args.runner) throw new Error('bench suite needs --runner <module exporting run(ctx)>');
        const suite = eco.benchmark.loadSuite(rest[1]);
        const mod = await import(pathToFileURL(path.resolve(args.runner)).href);
        const result = await eco.benchmark.run(suite, { runner: mod.run || mod.default, skill: args.skill, repetitions: Number(args.repetitions || 3) });
        return out({ skill: result.skill, conditions: result.conditions, comparison: result.comparison }, true);
      }
      throw new Error('Usage: bench suite <file> --runner <module> | bench import <file>');
    }
    case 'evolve': {
      const sub = rest[0] || 'observe';
      if (sub === 'observe') return out(eco.evolution.observe(), true);
      if (sub === 'propose') return out(await eco.evolution.propose({ enabled: Boolean(args.enable) }), true);
      if (sub === 'list') return out(eco.evolution.candidates(), true);
      if (sub === 'validate') return out(await eco.evolution.validate(rest[1]), true);
      if (sub === 'benchmark') {
        if (!args.runs) throw new Error('evolve benchmark needs --runs <file with recorded runs>');
        const data = JSON.parse(fs.readFileSync(path.resolve(args.runs), 'utf8'));
        return out(eco.evolution.recordBenchmark(rest[1], eco.benchmark.analyseRuns(data.runs).comparison), true);
      }
      if (sub === 'approve') return out(eco.evolution.approve(rest[1], { by: args.by }), true);
      if (sub === 'reject') return out(eco.evolution.reject(rest[1], args.reason), true);
      throw new Error(`Unknown evolve subcommand "${sub}"`);
    }
    case 'stats':
      return out({ skills: feedback.stats(), reviewQueue: feedback.reviewQueue() }, true);
    case 'workflow': {
      if (rest[0] === 'list' || !rest[0]) return out(listWorkflows(eco.root), true);
      if (rest[0] === 'plan') {
        const wf = loadWorkflow(eco.root, rest[1]);
        return out(await planWorkflow(rest.slice(2).join(' '), wf, router, { projectDir }), true);
      }
      throw new Error(`Unknown workflow subcommand "${rest[0]}"`);
    }
    case 'index': {
      const index = registry.rebuild();
      return out({ skills: index.count, problems: index.problems.length }, true);
    }
    case 'catalog': {
      if (rest[0] !== 'refresh') throw new Error('Usage: catalog refresh [owner/repo ...]');
      const cat = await refreshCatalog({ root: eco.root, github: discovery.github, repos: rest.slice(1), log: (m) => console.error(m) });
      return out({ skills: cat.count, repositories: Object.keys(cat.repositories) }, true);
    }
    case 'opencode': {
      if (rest[0] === 'install') return out(installOpenCode({ root: eco.root, scope: args.scope || 'project', dir: args.dir ? path.resolve(args.dir) : projectDir }), true);
      if (rest[0] === 'status') return out(openCodeStatus({ root: eco.root, dir: projectDir }), true);
      throw new Error('Usage: opencode install|status');
    }
    default:
      console.error(`Unknown command "${cmd}"\n`);
      console.log(HELP);
      process.exitCode = 2;
  }
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exitCode = 1;
});
