#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEcosystem } from '../src/index.js';
import { HttpClient } from '../src/core/http.js';
import { REPO_ROOT, readJson } from '../src/core/paths.js';
import { scoreRoutingCase, summariseRouting } from '../src/benchmark/routing.js';
import { bm25Search } from '../src/discovery/search.js';
import { ftsAvailable, ftsCandidates } from '../src/discovery/fts.js';

export async function runRoutingBenchmark({ root = REPO_ROOT, gold } = {}) {
  const suite = gold || readJson(path.join(REPO_ROOT, 'bench', 'routing-gold.json'), { tasks: [] });
  const http = new HttpClient({ cacheDir: null, offline: true });
  const eco = createEcosystem({ root, http });
  eco.registry.load();

  const catalog = eco.discovery.catalog();
  const installed = eco.registry.all();
  const timeSearch = (docs, query, rounds = 15) => {
    const t0 = performance.now();
    for (let i = 0; i < rounds; i++) bm25Search(docs, query, { limit: 10 });
    return (performance.now() - t0) / rounds;
  };

  const mem0 = process.memoryUsage();
  const started = performance.now();
  const cases = [];
  for (const task of suite.tasks) {
    const t0 = performance.now();
    const result = await eco.router.route(task.task, { external: 'never', inspect: true, cache: false, project: { traits: task.projectTraits || [] } });
    const scored = scoreRoutingCase(task, result);
    scored.latencyMs = Number((performance.now() - t0).toFixed(2));
    cases.push(scored);
  }
  const elapsed = performance.now() - started;
  const mem1 = process.memoryUsage();

  const fts = await ftsAvailable();
  let ftsMs = null;
  if (fts) {
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) await ftsCandidates(catalog, 'godot csharp multiplayer', { limit: 40 });
    ftsMs = Number(((performance.now() - t0) / 10).toFixed(2));
  }

  return {
    summary: summariseRouting(cases, {
      latencyMs: Number((elapsed / suite.tasks.length).toFixed(2)),
      totalMs: Number(elapsed.toFixed(1)),
      heapUsedMB: Number((mem1.heapUsed / 1048576).toFixed(2)),
      rssMB: Number((mem1.rss / 1048576).toFixed(2)),
      heapDeltaMB: Number(((mem1.heapUsed - mem0.heapUsed) / 1048576).toFixed(2)),
      llmCalls: 0,
    }),
    search: {
      installed: installed.length,
      catalog: catalog.length,
      bm25InstalledMs: Number(timeSearch(installed, 'godot unit tests').toFixed(2)),
      bm25CatalogMs: Number(timeSearch(catalog, 'godot csharp multiplayer').toFixed(2)),
      fts5Available: fts,
      fts5CatalogMs: ftsMs,
    },
    failures: cases.filter((c) => !c.passed).map((c) => ({ id: c.id, selected: c.selected, outcome: c.outcome, missing: c.missing, forbidden: c.forbidden })),
    cases,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const report = await runRoutingBenchmark();
  const out = path.join(REPO_ROOT, 'bench', 'routing-results.json');
  fs.writeFileSync(out, `${JSON.stringify({ summary: report.summary, search: report.search, failures: report.failures }, null, 2)}\n`);
  console.log(JSON.stringify({ summary: report.summary, search: report.search, failures: report.failures }, null, 2));
  // A failing gold case fails the run, so CI catches routing regressions.
  if (report.failures.length) process.exitCode = 1;
}
