#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createEcosystem } from './index.js';
import { renderLevel0 } from './registry/registry.js';
import { evaluateSkill, renderReport } from './evaluator/evaluator.js';
import { scanFiles, scanSkillDir } from './security/scanner.js';
import { readSecurityEvents } from './security/events.js';
import { classifyTree } from './discovery/sources/github.js';
import { recordRouteGap, summarizeGaps } from './discovery/gap.js';
import { refreshCatalog } from './discovery/catalog.js';
import { parseSpec } from './manager/manager.js';
import { listWorkflows, loadWorkflow, planWorkflow } from './workflows/engine.js';
import { createRoleWorktrees, removeRoleWorktrees } from './workflows/worktrees.js';
import { importTraces } from './execution/traces.js';
import { importHostFeedback } from './integrations/feedback-hook.js';
import { createUiServer } from './ui/server.js';
import { readJson, writeJson } from './core/paths.js';
import { extractCapabilities } from './router/capabilities.js';
import { detectProject } from './core/project.js';
import { parseArgs } from './core/args.js';
import { didYouMean } from './core/text.js';
import { runDoctor, renderDoctor } from './optimization/doctor.js';
import { installOpenCode, openCodeStatus } from './integrations/opencode/install.js';
import { installHost, hostStatus, HOSTS } from './integrations/hosts.js';
import { resolveSkills } from './router/resolve.js';
import { answerCoverage, coverageReport } from './coverage/coverage.js';
import { compareSkills, findSkill, loadInventory, relationships } from './inventory/query.js';
import { loadProfiles, saveCustomProfile, setActiveProfile, setDisabled } from './profiles/profiles.js';

const HELP = `infaix-skills <command> [options]

Discovery and routing
  route <task>            Select the skills a task needs (--load, --select a,b, --disable a,b,
                          --experimental, --external auto|never|always, --budget N, --profile id,
                          --inspect, --json)
  resolve <task>          Search, evaluate and recommend skills for a gap; never installs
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
  security                Recent security events

Management
  install <spec>          Install into quarantine (--collection, --as name, --allow-partial)
  approve <id>            Promote after review (--to collection, --accept-licence)
  uninstall | update | pin | unpin | rollback [--version v] | fork <id> [newId] | export <id> <dir>
                          pin --scope project [--version v] stores a project-level version pin
  relock <id> | --all     Show local edits to installed skills; --yes accepts them into the lockfile
                          (--accept-licence, --by name)

Generation
  generate <need>         Generate a skill if nothing suitable exists (--name, --category, --one-off, --force)
  validate [id]           Validate the registry, or a generated skill's routing tests

Execution feedback
  feedback                Record an outcome (--task, --skills a,b, --success, --useful, --followed,
                          --tests-passed, --unnecessary a,b, --better id, --tools a,b, --notes)
  feedback import <file>  Import host session traces into feedback (--host name)
  feedback hook <file>    Record a host event or trace through the same feedback store (--host name)
  stats                   Feedback statistics and review queue

Benchmarking, health and evolution
  bench suite <file>      Run a live A/B benchmark: needs a runner module (--runner m.mjs,
                          --skill id, --repetitions N)
  bench import <file>     Score recorded runs ({ skill, runs: [...] })
  bench route             Score the routing gold set (Recall@k, MRR, NDCG, latency)
  bench compare <a> <b> --runs <file>
                          Head-to-head comparison of two overlapping skills
  health                  Label skills effective/redundant/outdated/expensive/incompatible/...
  evolve observe          Cluster execution records and report gaps and outdated skills
  evolve propose          Create candidate drafts (--enable required)
  evolve list | validate <id> | benchmark <id> --runs <file> | approve <id> --by <name> | reject <id>

Workflows
  workflow list | workflow plan <id> <task>
  workflow worktrees <id> <task>   Create isolated worktrees for writing roles (--allow-dirty)
  workflow worktrees-clean         Remove worktrees recorded in .infaix/worktrees.json

Library
  inventory [id]          Catalogue summary, or one inventoried skill
  coverage [question]     Capability coverage, or answer a coverage question
  compare <id> <id>       Compare overlapping inventoried skills
  profile list | profile use <id> [--project] | profile save <json>
  disable <id> | enable <id>
  revoke <id> [--reason text] | reject <id> [--reason text]
  quarantine              List quarantined skills
  gaps [question]         Same coverage lookup used before generating a skill

Maintenance
  gaps                    Tasks no skill matched, most frequent first (--all includes one-offs)
  doctor                  Check the index, lockfile, installed skills and host installs
  index                   Rebuild registry/index.json
  catalog refresh [repo]  Harvest external skill metadata
  opencode install        Register with OpenCode (--scope project|global, --dir path)
  opencode status
  host install            Expose only the router skill (--host cursor|opencode|claude-code|infaixcode,
                          --scope project|global, --dir path)
  host status
  ui                      Local read-mostly management interface (--port 4173)

Global: --root <dir> (registry root), --project <dir>, --offline, --json`;

const list = (v) => (v && v !== true ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : []);
const bool = (v) => (v === undefined ? undefined : v === true || /^(true|yes|1)$/i.test(v));

// Commands whose first argument is required.
const NEEDS_ARG = { show: 'id', load: 'id', evaluate: 'id|spec', inspect: 'spec', classify: 'owner/repo', scan: 'id|dir', install: 'spec', approve: 'id', uninstall: 'id', update: 'id', pin: 'id', unpin: 'id', rollback: 'id', fork: 'id', export: 'id', revoke: 'id', reject: 'id', enable: 'id', disable: 'id' };

function renderRelock(r) {
  if (!r.skills.length) return 'Nothing to relock: installed skills match the lockfile.';
  const lines = [];
  for (const s of r.skills) {
    lines.push(`${s.id} [${s.collection}] scan=${s.scan}${s.moved ? ` moved ${s.moved.from} -> ${s.moved.to}` : ''}${s.stale ? '' : ' (matches the lockfile)'}`);
    if (s.files) for (const [kind, names] of Object.entries(s.files)) for (const name of names) lines.push(`  ${kind}: ${name}`);
    else if (s.changed) lines.push(`  changed files unknown (no per-file record); try: git log -p -- skills/${s.collection}/${s.id}`);
    for (const f of s.findings) lines.push(`  finding ${f.severity} ${f.rule} ${f.file}:${f.line}`);
    for (const b of s.blockers) lines.push(`  BLOCKED: ${b}`);
  }
  if (r.applied) lines.push(`Relocked ${r.relocked.length}. Lockfile backup: ${r.lockBackup}`);
  else lines.push('Nothing written. Review the changes, then re-run with --yes to accept them.');
  return lines.join('\n');
}

function out(data, json, text) {
  if (json) console.log(JSON.stringify(data, null, 2));
  else console.log(typeof text === 'function' ? text(data) : text ?? data);
}

const renderLoaded = (l) => (l.error ? `(not loaded: ${l.error})` : l.alreadyLoaded ? '(already loaded this session)' : l.content);

function renderRoute(r) {
  const lines = [`Decision: ${r.outcome || r.decision} (${r.decision}) - ${r.reason}`];
  if (r.confidence != null) lines.push(`Confidence: ${r.confidence} (routing only; trust is separate)`);
  if (r.capabilities.length) lines.push(`Capabilities: ${r.capabilities.map((c) => `${c.id}(${c.evidence.join('/')})`).join(', ')}`);
  if (r.retrieval) lines.push(`Retrieval: ${r.retrieval.method}; candidates ${r.retrieval.candidates}; reranked ${r.retrieval.reranked}`);
  for (const s of r.selected) lines.push(`  + ${s.id}  [${s.reason}] score=${s.score ?? '-'} ~${s.tokens} tokens${s.selectionReasons?.length ? ` | ${s.selectionReasons.join('; ')}` : ''}`);
  if (r.plan.steps.length) lines.push(`Plan (${r.plan.mode}): ${r.plan.steps.map((s) => `${s.phase}[${s.skills.join(s.parallel ? ' || ' : ', ')}]`).join(' -> ')}`);
  if (r.dependencies.some((d) => d.missing)) lines.push(`Missing dependencies: ${r.dependencies.filter((d) => d.missing).map((d) => `${d.dependency} (for ${d.skill})`).join(', ')}`);
  if (r.conflicts.length) lines.push(`Conflicts: ${r.conflicts.map((c) => `${c.between.join(' x ')} -> ${c.resolution}`).join('; ')}`);
  if (r.uncovered.length) lines.push(`Uncovered: ${r.uncovered.join(', ')}`);
  for (const s of r.suggestions.external) lines.push(`  ? ${s.id} (${s.tier}) ${s.description || ''} -> ${s.action}`);
  if (r.suggestions.consider?.length) lines.push('Possibly relevant (not loaded; use `load <id>` if one fits):', ...r.suggestions.consider.map((s) => `  ~ ${s.id}: ${s.description}`));
  for (const s of r.suggestions.approval || []) lines.push(`  ! ${s.id} is quarantined -> ${s.action}`);
  if (r.suggestions.generate) lines.push(`  ! ${r.suggestions.generate.action}`);
  if (r.budget) lines.push(`Budget: ${r.budget.total}/${r.budget.limit} tokens, remaining ${r.budget.remaining}; references stay lazy (${r.budget.references})`);
  if (r.budget?.dropped?.length) lines.push(`Budget drops: ${r.budget.dropped.map((d) => `${d.id} (${d.reason})`).join('; ')}`);
  lines.push(`Tokens: discovery ${r.tokens.discovery}, selection ${r.tokens.selection}, loaded ${r.tokens.loaded}, skills to load ~${r.tokens.estimatedExecution}`);
  if (r.inspector) {
    lines.push('Inspector:');
    for (const c of r.inspector.considered.slice(0, 8)) lines.push(`  ${c.id} score=${c.score} body=${c.bodyMatch ?? 0} ${c.verdict} covers=${(c.covers || []).join(',') || '-'}`);
    for (const rej of r.inspector.rejected.slice(0, 8)) lines.push(`  rejected ${rej.id}: ${rej.reason}`);
  }
  if (r.loaded) for (const l of r.loaded) lines.push('', `===== ${l.id} =====`, renderLoaded(l));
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
  if (Object.hasOwn(NEEDS_ARG, cmd) && !rest[0]) throw new Error(`${cmd} needs <${NEEDS_ARG[cmd]}>`);

  const projectDir = path.resolve(typeof args.project === 'string' ? args.project : process.cwd());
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
        profile: args.profile,
        inspect: Boolean(args.inspect),
      });
      recordRouteGap(eco.root, task, r);
      return out(r, json, renderRoute);
    }
    case 'resolve': {
      const task = rest.join(' ');
      if (!task) throw new Error('resolve needs a task description');
      const r = await resolveSkills(eco, task, { projectDir, external: args.external || 'auto' });
      return out(r, json, (d) =>
        [
          renderRoute(d.route),
          `Resolve swarm: ${d.swarm.roles.join(' -> ')}; installed=${d.installed}`,
          ...d.swarm.recommend.actions.map((a) => `  -> ${a.id || 'none'}: ${a.action}`),
          d.swarm.recommend.note,
        ].join('\n'),
      );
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
      const security = c.dir ? scanSkillDir(c.dir) : c.files ? scanFiles(c.files) : undefined;
      const ev = evaluateSkill(c.meta, {
        requiredCaps,
        project: detectProject(projectDir),
        installedIds: new Set(registry.all().map((s) => s.id)),
        content: c.content,
        files: c.files,
        security,
        feedback: feedback.forSkill(c.meta.id),
      });
      const extra = c.files ? { files: Object.keys(c.files), scripts: Object.keys(c.files).filter((f) => /\.(sh|ps1|py|js|mjs|cjs|ts|bat|cmd)$/.test(f)) } : {};
      return out({ ...ev, ...extra }, json, (d) => `${renderReport(d, c.meta)}${extra.files ? `\nFiles: ${extra.files.join(', ')}\nScripts (not executed): ${extra.scripts.join(', ') || 'none'}` : ''}`);
    }
    case 'classify': {
      const t = await discovery.github.tree(rest[0], undefined, { pin: false });
      const kinds = classifyTree(t.entries.map((e) => e.path));
      return out(kinds, json, (k) => Object.entries(k).map(([kind, v]) => (kind === 'layout' ? `layout        ${v.layout}  hermes=${v.hermes} openclaw=${v.openclaw}` : `${kind.padEnd(13)} ${String(v.count).padStart(4)}  ${v.sample.slice(0, 3).join(', ')}`)).join('\n'));
    }
    case 'scan': {
      const meta = registry.get(rest[0]);
      const dir = meta ? path.join(eco.root, meta.path) : path.resolve(rest[0]);
      return out(scanSkillDir(dir), true);
    }
    case 'security':
      return out(readSecurityEvents(eco.root, { limit: Number(args.limit || 50) }), true);
    case 'install':
      return out(await manager.install(rest[0], { collection: args.collection, as: args.as, catalog: discovery.catalog(), force: Boolean(args.force), allowPartial: Boolean(args['allow-partial']) }), true);
    case 'approve':
      return out(manager.approve(rest[0], { to: args.to, acceptLicence: Boolean(args['accept-licence']) }), true);
    case 'uninstall':
      return out(manager.uninstall(rest[0]), true);
    case 'update':
      return out(await manager.update(rest[0], { ref: args.ref, force: Boolean(args.force), allowPartial: Boolean(args['allow-partial']) }), true);
    case 'pin':
    case 'unpin':
      return out(manager.pin(rest[0], cmd === 'pin', { projectDir: args.scope === 'project' ? projectDir : undefined, version: args.version }), true);
    case 'relock':
      return out(manager.relock(rest[0], { all: Boolean(args.all), yes: Boolean(args.yes), acceptLicence: Boolean(args['accept-licence']), by: typeof args.by === 'string' ? args.by : undefined }), json, renderRelock);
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
    case 'feedback': {
      if (rest[0] === 'import' || rest[0] === 'hook') {
        if (!rest[1]) throw new Error(`feedback ${rest[0]} needs a trace file`);
        const raw = fs.readFileSync(path.resolve(rest[1]), 'utf8');
        const imported = rest[0] === 'hook'
          ? importHostFeedback(feedback, raw, { host: args.host })
          : importTraces(raw, { host: args.host }).map((entry) => feedback.record(entry));
        return out({ imported: imported.length, host: args.host || null }, true);
      }
      return out(
        feedback.record({
          task: args.task,
          skills: list(args.skills),
          succeeded: bool(args.success) ?? null,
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
    }
    case 'health': {
      const project = detectProject(projectDir);
      return out(eco.health.report({ projectTraits: project.traits }), json, (d) =>
        [...d.skills.filter((s) => !s.labels.every((l) => l === 'unproven' || l === 'neutral')).map((s) => `${s.id}: ${s.labels.join(', ')}${s.reasons.length ? ` (${s.reasons.join('; ')})` : ''}`), `Summary: ${JSON.stringify(d.summary)}`].join('\n'),
      );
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
    case 'bench': {
      if (rest[0] === 'route') {
        const { runRoutingBenchmark } = await import('../bench/routing-benchmark.js');
        return out(await runRoutingBenchmark({ root: eco.root }), true);
      }
      if (rest[0] === 'import') {
        if (!rest[1]) throw new Error('bench import needs a runs file');
        const data = JSON.parse(fs.readFileSync(path.resolve(rest[1]), 'utf8'));
        return out(eco.benchmark.analyseRuns(data.runs, { skill: data.skill || null, suite: data.suite || 'imported' }), true);
      }
      if (rest[0] === 'compare') {
        if (!rest[1] || !rest[2] || !args.runs) throw new Error('bench compare needs <skillA> <skillB> --runs <file>');
        const data = JSON.parse(fs.readFileSync(path.resolve(args.runs), 'utf8'));
        return out(eco.benchmark.compareSkills(data.runs, rest[1], rest[2]), true);
      }
      if (rest[0] === 'suite') {
        if (!args.runner) throw new Error('bench suite needs --runner <module exporting run(ctx)>');
        const suite = eco.benchmark.loadSuite(rest[1]);
        const mod = await import(pathToFileURL(path.resolve(args.runner)).href);
        const result = await eco.benchmark.run(suite, { runner: mod.run || mod.default, skill: args.skill, repetitions: Number(args.repetitions || 3) });
        return out({ skill: result.skill, conditions: result.conditions, comparison: result.comparison }, true);
      }
      throw new Error('Usage: bench route | bench suite <file> --runner <module> | bench import <file> | bench compare <a> <b> --runs <file>');
    }
    case 'stats':
      return out({ skills: feedback.stats(), reviewQueue: feedback.reviewQueue() }, true);
    case 'workflow': {
      if (rest[0] === 'list' || !rest[0]) return out(listWorkflows(eco.root), true);
      if (rest[0] === 'plan') {
        const wf = loadWorkflow(eco.root, rest[1]);
        return out(await planWorkflow(rest.slice(2).join(' '), wf, router, { projectDir }), true);
      }
      if (rest[0] === 'worktrees') {
        const wf = loadWorkflow(eco.root, rest[1]);
        const plan = await planWorkflow(rest.slice(2).join(' '), wf, router, { projectDir });
        if (plan.refused) return out(plan, true);
        const created = createRoleWorktrees({ repoDir: projectDir, workflowId: wf.id, roles: plan.roles, allowDirty: Boolean(args['allow-dirty']) });
        const file = path.join(projectDir, '.infaix', 'worktrees.json');
        // Earlier runs stay recorded, or worktrees-clean could no longer remove them.
        const earlier = readJson(file, { worktrees: [] }).worktrees || [];
        writeJson(file, { workflow: wf.id, createdAt: new Date().toISOString(), worktrees: [...earlier, ...created] });
        return out({ plan, worktrees: created }, true);
      }
      if (rest[0] === 'worktrees-clean') {
        const recorded = readJson(path.join(projectDir, '.infaix', 'worktrees.json'), { worktrees: [] });
        const result = removeRoleWorktrees({ repoDir: projectDir, worktrees: recorded.worktrees });
        // Worktrees holding uncommitted or unmerged work are kept, so keep their record too.
        writeJson(path.join(projectDir, '.infaix', 'worktrees.json'), { worktrees: result.kept });
        return out(result, true);
      }
      throw new Error(`Unknown workflow subcommand "${rest[0]}"`);
    }
    case 'gaps':
      return out(summarizeGaps(eco.root, { minCount: args.all ? 1 : 2, limit: Number(args.limit) || 10 }), json, (gaps) =>
        gaps.map((g) => `${g.count}x ${g.task} (last ${g.lastSeen.slice(0, 10)})`).join('\n') || 'No repeated gaps recorded.');
    case 'doctor': {
      const report = runDoctor(eco, { projectDir });
      if (report.status === 'error') process.exitCode = 1;
      return out(report, json, renderDoctor);
    }
    case 'index': {
      const index = registry.rebuild();
      return out({ skills: index.count, problems: index.problems.length }, true);
    }
    case 'inventory': {
      if (rest[0]) return out(findSkill(eco.root, rest[0]) || { error: 'not found' }, true);
      const inv = loadInventory(eco.root);
      return out({ counts: inv.counts, repositories: inv.repositories?.length, groups: relationships(eco.root).groups.length }, json, (d) => JSON.stringify(d, null, 2));
    }
    case 'coverage':
    case 'gaps': {
      if (rest.length) return out(answerCoverage(rest.join(' '), { root: eco.root, registry, catalog: discovery.catalog() }), true);
      const report = coverageReport({ root: eco.root, registry, catalog: discovery.catalog() });
      return out({ gaps: report.gaps, overlaps: report.overlaps.slice(0, 12), skillsConsidered: report.skillsConsidered, capabilities: report.capabilities.map((c) => ({ id: c.id, count: c.count, installed: c.installed })) }, true);
    }
    case 'compare':
      return out(compareSkills(eco.root, rest), true);
    case 'profile': {
      if (rest[0] === 'list' || !rest[0]) return out(loadProfiles(eco.root).map((p) => ({ id: p.id, description: p.description, source: p.source })), true);
      if (rest[0] === 'use' && !rest[1]) throw new Error('profile use needs <id>');
      if (rest[0] === 'use') return out(setActiveProfile(eco.root, projectDir, rest[1], { project: Boolean(args.project) }), true);
      if (rest[0] === 'save') return out(saveCustomProfile(eco.root, JSON.parse(rest.slice(1).join(' ') || '{}')), true);
      throw new Error('Usage: profile list | profile use <id> | profile save <json>');
    }
    case 'disable':
      return out(setDisabled(eco.root, rest[0], true), true);
    case 'enable':
      return out(setDisabled(eco.root, rest[0], false), true);
    case 'revoke':
      return out(manager.revoke(rest[0], args.reason || rest.slice(1).join(' ') || 'revoked'), true);
    case 'reject':
      return out(manager.reject(rest[0], args.reason || 'rejected after review'), true);
    case 'quarantine':
      return out(registry.all().filter((s) => s.collection === 'quarantine').map((s) => ({ id: s.id, license: s.license, description: s.description })), true);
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
    case 'host': {
      if (rest[0] === 'install') {
        const host = args.host || rest[1];
        if (!host) throw new Error(`host install needs --host ${HOSTS.join('|')}`);
        return out(installHost({ root: eco.root, host, scope: args.scope || 'project', dir: args.dir ? path.resolve(args.dir) : projectDir }), true);
      }
      if (rest[0] === 'status' || !rest[0]) return out(hostStatus({ root: eco.root, dir: projectDir }), true);
      throw new Error('Usage: host install --host cursor|opencode|claude-code|infaixcode | host status');
    }
    case 'ui': {
      const ui = createUiServer(eco, { port: Number(args.port || 4173) });
      const address = await ui.listen();
      console.log(`Infaix Skills UI on http://127.0.0.1:${address.port}`);
      return;
    }
    default:
      console.error(`Unknown command "${cmd}".${didYouMean(cmd, [...HELP.matchAll(/^  ([a-z]+)/gm)].map((m) => m[1]))}\n`);
      console.log(HELP);
      process.exitCode = 2;
  }
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exitCode = 1;
});
