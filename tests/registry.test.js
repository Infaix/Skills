import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRoot, ecosystem, cleanup } from './helpers.js';

const root = makeRoot({
  skills: [
    {
      id: 'alpha',
      meta: { category: 'testing', capabilities: ['unit-testing'], summary: 'Alpha summary.', references: { guide: { file: 'references/guide.md', when: 'deep dive' } } },
      body: 'BODY-MARKER '.repeat(200),
      files: { 'references/guide.md': 'REFERENCE-MARKER '.repeat(100), 'references/unrelated.md': 'UNRELATED '.repeat(100) },
    },
    { id: 'beta', meta: { category: 'debugging', capabilities: ['root-cause-analysis'] } },
    { id: 'gamma-exp', collection: 'experimental', meta: { capabilities: ['unit-testing'] } },
  ],
});
after(() => cleanup(root));

test('index contains metadata only, never instruction bodies', () => {
  const { registry } = ecosystem(root);
  const raw = fs.readFileSync(path.join(root, 'registry', 'index.json'), 'utf8');
  assert.ok(!raw.includes('BODY-MARKER'));
  assert.ok(!raw.includes('REFERENCE-MARKER'));
  const alpha = registry.get('alpha');
  assert.equal(alpha.trust, 'trusted');
  assert.ok(alpha.contextTokens.full > 500);
  assert.equal(alpha.references.guide.when, 'deep dive');
});

test('trust follows collection; experimental excluded from default listing', () => {
  const { registry } = ecosystem(root);
  assert.equal(registry.get('gamma-exp').trust, 'experimental');
  assert.ok(!registry.list().some((s) => s.id === 'gamma-exp'));
  assert.ok(registry.list({ includeExperimental: true }).some((s) => s.id === 'gamma-exp'));
});

test('three loading levels are recorded separately and grow in size', () => {
  const { registry, ledger } = ecosystem(root);
  registry.level0(registry.list());
  registry.summary('alpha');
  const full = registry.loadFull('alpha');
  assert.ok(full.content.includes('BODY-MARKER'));
  assert.equal(full.references.length, 0, 'references are not loaded unless requested');
  const s = ledger.summary().byLevel;
  assert.ok(s.L0 < s.L2 && s.L1 < s.L2);
});

test('level 2 is not repeated within a session and references load on demand', () => {
  const { registry, ledger } = ecosystem(root);
  registry.loadFull('alpha');
  const again = registry.loadFull('alpha');
  assert.equal(again.alreadyLoaded, true);
  assert.equal(again.content, undefined);
  assert.equal(ledger.entries.filter((e) => e.level === 'L2').length, 1);

  const ref = registry.loadReference('alpha', 'guide');
  assert.ok(ref.content.includes('REFERENCE-MARKER'));
  assert.equal(registry.loadReference('alpha', 'guide').alreadyLoaded, true);
  assert.ok(registry.loadReference('alpha', 'unrelated').error, 'unregistered files are not loadable');
});
