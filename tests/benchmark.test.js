import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBenchmark } from '../bench/token-benchmark.js';

test('selective loading is far cheaper than loading all skills', async () => {
  const r = await runBenchmark();
  assert.ok(r.scopes.installed.metadataOnly < r.scopes.installed.loadAll);
  assert.ok(r.selective.average < r.scopes.installed.loadAll);
  assert.ok(r.savings.installed.vsLoadAll >= 80, `only ${r.savings.installed.vsLoadAll}% saved`);
  assert.ok(r.savings.ecosystem.vsLoadAll >= 95, `only ${r.savings.ecosystem.vsLoadAll}% saved`);
});

test('router overhead stays below a flat metadata listing of the ecosystem', async () => {
  const r = await runBenchmark();
  assert.ok(r.selective.averageRouterOverhead < r.scopes.ecosystem.metadataOnly);
});

test('no-skill tasks cost no instruction tokens', async () => {
  const r = await runBenchmark();
  for (const t of r.perTask.filter((x) => x.decision === 'none')) assert.equal(t.loaded, 0);
});
