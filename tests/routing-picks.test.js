import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createEcosystem } from '../src/index.js';
import { REPO_ROOT } from '../src/core/paths.js';
import { extractCapabilities } from '../src/router/capabilities.js';
import { makeRoot, ecosystem, cleanup } from './helpers.js';

test('patterns match phrasings with words in between, without the old false positives', () => {
  const ids = (t) => extractCapabilities(t).map((c) => c.id);
  assert.ok(ids('the report takes 40 seconds to load').includes('performance-profiling'));
  assert.ok(ids('write me a small skill for changelogs').includes('skill-authoring'));
  assert.ok(!ids('show the user profiles page').includes('performance-profiling'));
  assert.ok(!ids('polish the ui of the dialog').includes('review-improve-loop'));
  assert.ok(ids('polish this code').includes('review-improve-loop'));
});

test('third-party trigger phrases route plain wording', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, offline: true });
  for (const [task, id] of [['make this email sound less like AI', 'humanizer'], ['make this landing page look less generic', 'hallmark']]) {
    const r = await eco.router.route(task, { external: 'never', cache: false, project: { traits: [] } });
    assert.ok(r.selected.some((s) => s.id === id), `${task} -> ${r.selected.map((s) => s.id)}`);
  }
});

test('rebuilding the index refreshes records whose files did not change', () => {
  const root = makeRoot({ skills: [{ id: 'alpha', description: 'Use when checking that index rules reach unchanged skills.', meta: { capabilities: ['unit-testing'] } }] });
  after(() => cleanup(root));
  const { registry } = ecosystem(root);
  const file = path.join(root, 'registry', 'index.json');
  const index = JSON.parse(fs.readFileSync(file, 'utf8'));
  index.skills[0].useWhen = ['stale value from an older indexer'];
  fs.writeFileSync(file, JSON.stringify(index));
  const rebuilt = registry.rebuild();
  assert.ok(!rebuilt.skills[0].useWhen.includes('stale value from an older indexer'));
});

test('an unmatched task gets a shortlist to judge, and a short instruction gets none', async () => {
  const root = makeRoot({
    skills: [
      { id: 'kettle-care', description: 'Use when descaling a kettle or other limescale problems.', meta: { capabilities: [], category: 'testing' } },
      { id: 'held-back', collection: 'quarantine', description: 'Use when descaling a kettle with limescale.', meta: { capabilities: [] } },
    ],
  });
  after(() => cleanup(root));
  const { router } = ecosystem(root);
  const opts = { external: 'never', cache: false, project: { traits: [] } };
  const long = await router.route('my kettle is full of limescale again', opts);
  assert.equal(long.selected.length, 0);
  assert.deepEqual(long.suggestions.consider.map((s) => s.id), ['kettle-care']);
  assert.equal(long.loaded, undefined);
  const short = await router.route('descale the kettle', opts);
  assert.deepEqual(short.suggestions.consider, []);
});
