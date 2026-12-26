import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bm25Search, expandSynonyms } from '../src/discovery/search.js';
import { ftsAvailable, ftsCandidates } from '../src/discovery/fts.js';
import { recordGap, summarizeGaps, redactTask, GAP_LOG_MAX_BYTES } from '../src/discovery/gap.js';
import { refreshCatalog } from '../src/discovery/catalog.js';
import { SkillsShSource } from '../src/discovery/sources/skillssh.js';
import { WellKnownSource } from '../src/discovery/sources/wellknown.js';
import { selectCanonical } from '../src/inventory/canonical.js';
import { expandQuery } from '../src/coverage/coverage.js';
import { SkillGenerator } from '../src/generator/generator.js';
import { makeRoot, ecosystem, cleanup, writeSkill } from './helpers.js';

const doc = (id, description) => ({ id, name: id, description });

test('synonyms apply to stemmed terms and prototype words do not crash', () => {
  const map = { kubernetes: ['k8s'], ts: ['typescript'] };
  assert.deepEqual(expandSynonyms(['kubernete'], map), ['k8']);
  assert.deepEqual(expandSynonyms(['t'], map), ['typescript']);
  assert.deepEqual(expandSynonyms(['constructor', 'toString'], map), []);
  assert.equal(bm25Search([doc('a', 'class constructor help')], 'constructor').length, 1);
});

test('matches repeated across fields still add up', () => {
  const docs = [doc('other', 'godot notes'), { id: 'godot', name: 'godot', description: 'godot godot' }];
  assert.equal(bm25Search(docs, 'godot')[0].doc.id, 'godot');
});

test('a much stronger match outranks one that only covers more query words', async () => {
  const root = makeRoot({
    catalog: [
      { id: 'o/r/web-accessibility', name: 'web-accessibility', description: 'Accessibility audits and accessibility fixes for any page.', tags: ['accessibility'] },
      { id: 'o/r/kitchen-sink', name: 'kitchen-sink', description: `Fix assorted issues. ${'Unrelated filler words about many other things. '.repeat(20)} accessibility web page` },
    ],
  });
  try {
    const { discovery } = ecosystem(root);
    const r = await discovery.search('fix accessibility issues in a web page', { tiers: ['catalog'], external: 'never' });
    assert.equal(r.results[0].name, 'web-accessibility');
  } finally {
    cleanup(root);
  }
});

test('unmatched well-known entries are not returned as candidates', async () => {
  const root = makeRoot();
  try {
    fs.writeFileSync(path.join(root, 'registry', 'sources.json'), JSON.stringify({ localPaths: [], external: { wellKnown: { origins: ['https://w.example'] } } }));
    const { discovery } = ecosystem(root, { routes: { 'w.example/.well-known/agent-skills': { skills: [{ name: 'cooking', description: 'Recipes.' }] } } });
    const r = await discovery.search('kafka consumer lag', { tiers: ['well-known'] });
    assert.deepEqual(r.results, []);
  } finally {
    cleanup(root);
  }
});

test('well-known falls back to the second index path and skips path-like names', async () => {
  const http = {
    get: async (url) => (url.includes('agent-skills') ? { meta: {} } : { skills: [{ name: '../evil' }, { name: 'ok' }] }),
  };
  const docs = await new WellKnownSource({ http, origins: ['https://w.example'] }).search();
  assert.deepEqual(docs.map((d) => d.name), ['ok']);
});

test('skills.sh resolve rejects dot segments and missing ids without requests', async () => {
  const github = { tree: async () => assert.fail('no request expected') };
  const source = new SkillsShSource({ http: null, github });
  assert.match((await source.resolve({ source: { repo: '../..', skillId: 'x' } })).resolveError, /unsupported/);
  github.tree = async () => ({ ref: 'main', entries: [] });
  assert.match((await source.resolve({ source: { repo: 'o/r' } })).resolveError, /no skill id/);
});

test('an FTS query with no indexable term falls back instead of matching nothing', async (t) => {
  if (!(await ftsAvailable())) return t.skip('no FTS5');
  assert.equal(await ftsCandidates([doc('r', 'R language')], 'R'), null);
});

test('catalogue refresh keeps entries whose fetch failed or was cut off', async () => {
  const entry = (name) => ({ id: `o/r/${name}`, name, source: { repo: 'o/r', path: `skills/${name}` } });
  const root = makeRoot({ catalog: [entry('a'), entry('b'), entry('c')] });
  try {
    fs.writeFileSync(path.join(root, 'registry', 'sources.json'), JSON.stringify({ approved: [{ repo: 'o/r' }] }));
    const harvest = (extra) => ({ harvest: async () => ({ resources: {}, skills: [entry('a')], errors: [], ...extra }) });
    const failed = await refreshCatalog({ root, github: harvest({ errors: [{ path: 'skills/b/SKILL.md', error: '403' }] }) });
    assert.deepEqual(failed.skills.map((s) => s.name), ['a', 'b']);
    const cut = await refreshCatalog({ root, github: harvest({ truncated: true }) });
    assert.deepEqual(cut.skills.map((s) => s.name), ['a', 'b']);
    const clean = await refreshCatalog({ root, github: harvest() });
    assert.deepEqual(clean.skills.map((s) => s.name), ['a']);
  } finally {
    cleanup(root);
  }
});

test('same folder name in different categories is not treated as a mirror', () => {
  const { kept } = selectCanonical(['skills/react/testing/SKILL.md', 'skills/vue/testing/SKILL.md', 'plugins/p/skills/react/testing/SKILL.md']);
  assert.deepEqual(kept, ['skills/react/testing/SKILL.md', 'skills/vue/testing/SKILL.md']);
});

test('coverage synonyms match whole words only', () => {
  assert.equal(expandQuery('trigger interest rapid'), 'trigger interest rapid');
  assert.match(expandQuery('blender rig'), /rigging/);
  assert.match(expandQuery('rest apis'), /authentication/);
});

test('generator refuses a taken folder and bad script names, and keeps output valid', async () => {
  const root = makeRoot();
  try {
    writeSkill(root, 'experimental', 'taken', { meta: { id: 'other-id' } });
    fs.writeFileSync(path.join(root, 'skills', 'experimental', 'taken', 'SKILL.md'), '---\nname: other-id\ndescription: Use when keeping this file.\n---\n');
    const { registry } = ecosystem(root);
    const discovery = { search: async () => ({ results: [] }), catalog: () => [] };
    const generator = new SkillGenerator({ registry, discovery });
    assert.equal((await generator.generate('zebra husbandry', { name: 'taken', force: true })).status, 'error');
    assert.match(fs.readFileSync(path.join(root, 'skills', 'experimental', 'taken', 'SKILL.md'), 'utf8'), /keeping this file/);

    assert.equal((await generator.generate('zebra husbandry', { name: 'zebra', scripts: { '..': 'x' } })).status, 'error');
    assert.equal(fs.existsSync(path.join(root, 'skills', 'experimental', 'zebra')), false);

    const made = await generator.generate('zebra\nhusbandry', { name: 'zebra', llm: async () => '' });
    assert.equal(made.draft, true);
    const md = fs.readFileSync(path.join(made.path, 'SKILL.md'), 'utf8');
    assert.match(md, /1\. TODO:/);
    assert.match(md, /^description: .*zebra husbandry/m);
  } finally {
    cleanup(root);
  }
});

test('gap log redacts, truncates, stays bounded, opts out and groups repeats', () => {
  const root = makeRoot();
  try {
    const secret = 'sk-abcdefghijklmnopqrstuvwx';
    const red = redactTask(`use ${secret} password=hunter2 a@b.com postgres://u:pw@host ${'word '.repeat(100)}`);
    for (const leak of [secret, 'hunter2', 'a@b.com', 'u:pw']) assert.ok(!red.includes(leak), leak);
    assert.ok(red.length <= 200);

    assert.equal(recordGap(root, 'tune a kazoo', { env: { INFAIX_GAP_LOG: '0' } }), false);
    assert.deepEqual(summarizeGaps(root), []);
    for (const task of ['tune a kazoo', 'Tune the kazoo', 'bake bread']) assert.equal(recordGap(root, task, { env: {} }), true);
    assert.deepEqual(summarizeGaps(root).map((g) => [g.task, g.count]), [['Tune the kazoo', 2]]);

    const file = path.join(root, '.infaix', 'gaps.jsonl');
    fs.appendFileSync(file, `${'x'.repeat(100)}\n`.repeat(3000));
    recordGap(root, 'one more', { env: {} });
    assert.ok(fs.statSync(file).size <= GAP_LOG_MAX_BYTES);
    assert.ok(fs.readFileSync(file, 'utf8').includes('one more'));

    // A log that cannot be written must not throw.
    fs.rmSync(file);
    fs.mkdirSync(file);
    assert.equal(recordGap(root, 'anything', { env: {} }), false);
  } finally {
    cleanup(root);
  }
});
