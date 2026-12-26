#!/usr/bin/env node
// Compares context cost of three strategies over the routing task suite:
//   1. load-all:      every skill's full SKILL.md in context
//   2. metadata-only: a Level 0 line for every skill (what a flat native skill list costs)
//   3. selective:     router discovery + selection + Level 2 of the selected skills only
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEcosystem } from '../src/index.js';
import { HttpClient } from '../src/core/http.js';
import { REPO_ROOT, readJson } from '../src/core/paths.js';
import { estimateTokens } from '../src/core/tokens.js';
import { renderLevel0 } from '../src/registry/registry.js';
import { toLevel0 } from '../src/core/schema.js';

export async function runBenchmark({ root = REPO_ROOT, tasks } = {}) {
  const suite = tasks || readJson(path.join(REPO_ROOT, 'bench', 'tasks.json'), { tasks: [] }).tasks;
  const http = new HttpClient({ cacheDir: null, offline: true });
  const base = createEcosystem({ root, http });
  const installed = base.registry.all().filter((s) => ['trusted', 'approved', 'approved-modified'].includes(s.trust));
  const catalog = base.discovery.catalog();

  const loadAll = (skills) =>
    skills.reduce((sum, s) => {
      if (s.path && fs.existsSync(path.join(root, s.path, 'SKILL.md'))) return sum + estimateTokens(fs.readFileSync(path.join(root, s.path, 'SKILL.md'), 'utf8'));
      return sum + (s.contextTokens?.full || 0);
    }, 0);
  const metadataOnly = (skills) => estimateTokens(renderLevel0(skills.map((s) => ({ ...toLevel0(s), description: s.description || '' }))));

  const scopes = {
    installed: { skills: installed.length, loadAll: loadAll(installed), metadataOnly: metadataOnly(installed) },
    ecosystem: { skills: installed.length + catalog.length, loadAll: loadAll(installed) + loadAll(catalog), metadataOnly: metadataOnly([...installed, ...catalog]) },
  };

  const perTask = [];
  for (const t of suite) {
    const eco = createEcosystem({ root, http });
    const r = await eco.router.route(t.task, { external: 'never', load: true, project: { traits: [] } });
    const loadedText = (r.loaded || []).map((l) => l.content || '').join('\n');
    const selective = r.tokens.routerOverhead + estimateTokens(loadedText);
    perTask.push({ task: t.task, decision: r.decision, skills: r.selected.map((s) => s.id), routerOverhead: r.tokens.routerOverhead, loaded: estimateTokens(loadedText), selective });
  }
  const avg = (k) => Math.round(perTask.reduce((s, x) => s + x[k], 0) / (perTask.length || 1));
  const selectiveAvg = avg('selective');
  const pct = (a, b) => (b ? Number(((1 - a / b) * 100).toFixed(2)) : null);

  return {
    tasks: perTask.length,
    scopes,
    selective: { average: selectiveAvg, averageRouterOverhead: avg('routerOverhead'), averageLoaded: avg('loaded'), max: Math.max(...perTask.map((p) => p.selective)) },
    savings: {
      installed: { vsLoadAll: pct(selectiveAvg, scopes.installed.loadAll), vsMetadataOnly: pct(selectiveAvg, scopes.installed.metadataOnly) },
      ecosystem: { vsLoadAll: pct(selectiveAvg, scopes.ecosystem.loadAll), vsMetadataOnly: pct(selectiveAvg, scopes.ecosystem.metadataOnly) },
    },
    perTask,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await runBenchmark();
  const row = (name, a, b, c) => `${name.padEnd(28)}${String(a).padStart(12)}${String(b).padStart(14)}${String(c).padStart(14)}`;
  console.log(`Token benchmark over ${r.tasks} tasks (~4 chars/token)\n`);
  console.log(row('scope', 'load-all', 'metadata-only', 'selective'));
  for (const [name, s] of Object.entries(r.scopes)) console.log(row(`${name} (${s.skills} skills)`, s.loadAll, s.metadataOnly, r.selective.average));
  console.log(`\nSelective average: router overhead ${r.selective.averageRouterOverhead} + loaded instructions ${r.selective.averageLoaded}; worst task ${r.selective.max}`);
  console.log(`Savings vs load-all: installed ${r.savings.installed.vsLoadAll}%, ecosystem ${r.savings.ecosystem.vsLoadAll}%`);
  console.log(`Savings vs metadata-only: installed ${r.savings.installed.vsMetadataOnly}%, ecosystem ${r.savings.ecosystem.vsMetadataOnly}%`);
  if (process.argv.includes('--json')) console.log(JSON.stringify(r, null, 2));
}
