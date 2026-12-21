import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeRoot, ecosystem, cleanup, writeSkill } from './helpers.js';
import { classifyTree, detectSkillLayout } from '../src/discovery/sources/github.js';

const localDir = fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-local-'));
writeSkill(localDir, '.', 'local-shader-skill', { description: 'Use when writing GLSL shaders and shader graph effects for games.' });
writeSkill(localDir, '.', 'godot-sprite-export', { description: 'Godot sprites for Godot.' });
writeSkill(localDir, '.', 'local-audio-mixing', { description: 'Use when mixing and mastering audio stems for trailers.' });

const catalog = [
  {
    id: 'acme/skills/terraform-drift',
    name: 'terraform-drift',
    description: 'Use when detecting terraform drift between state and live cloud resources.',
    category: 'infrastructure',
    capabilities: ['cloud-infrastructure'],
    tags: [],
    source: { type: 'github', repo: 'acme/skills', ref: 'main', path: 'skills/terraform-drift' },
    trust: 'untrusted',
    installed: false,
  },
];

const root = makeRoot({
  skills: [
    { id: 'godot-dev', description: 'Use when building games in the Godot engine with GDScript scenes and signals.', meta: { category: 'game-development', capabilities: ['godot'], tags: ['godot', 'gdscript'] } },
    { id: 'pytest-helper', description: 'Use when writing pytest unit tests and fixtures for Python code.', meta: { category: 'testing', capabilities: ['unit-testing'], tags: ['pytest'] } },
  ],
  catalog,
  localPaths: [path.join(localDir, 'skills', '.')],
});
after(() => {
  cleanup(root);
  cleanup(localDir);
});

const routes = {
  'skills.sh/api/search': { skills: [{ id: 'vercel-labs/agent-skills/kafka-ops', source: 'vercel-labs/agent-skills', skillId: 'kafka-ops', name: 'kafka-ops', installs: 999999 }] },
  'api.github.com/search/repositories': { items: [] },
};

test('installed tier answers first; external sources are not contacted', async () => {
  const { discovery, fetchImpl } = ecosystem(root, { routes });
  const r = await discovery.search('godot gdscript scenes', { minResults: 1 });
  assert.equal(r.results[0].id, 'godot-dev');
  assert.equal(r.results[0].tier, 'installed');
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(r.externalRequests, 0);
});

test('equal coverage across tiers ranks the higher-priority tier first', async () => {
  const { discovery } = ecosystem(root, { routes });
  const r = await discovery.search('godot multiplayer', { external: 'never', exhaustive: true });
  const local = r.results.find((x) => x.id === 'godot-sprite-export');
  const installed = r.results.find((x) => x.id === 'godot-dev');
  assert.equal(local.coverage, installed.coverage);
  // Scores are computed inside each tier, so raw BM25 values are not a cross-tier ranking key.
  // Equal coverage must still prefer the installed tier.
  assert.equal(r.results[0].id, 'godot-dev');
  assert.equal(r.results[0].tier, 'installed');
});

test('local and catalogue tiers are searched before external ones', async () => {
  const { discovery, fetchImpl } = ecosystem(root, { routes });
  const shader = await discovery.search('glsl shader effects', { minResults: 1 });
  assert.equal(shader.results[0].id, 'local-shader-skill');
  assert.equal(shader.results[0].tier, 'local');
  const drift = await discovery.search('terraform drift detection', { minResults: 1 });
  assert.equal(drift.results[0].tier, 'catalog');
  assert.equal(fetchImpl.calls.length, 0);
});

test('external tiers are used only when local metadata is insufficient', async () => {
  const { discovery, fetchImpl } = ecosystem(root, { routes });
  const r = await discovery.search('kafka consumer operations', { minResults: 1 });
  assert.ok(fetchImpl.calls.some((u) => u.includes('skills.sh')));
  const kafka = r.results.find((x) => x.id.endsWith('kafka-ops'));
  assert.equal(kafka.tier, 'skills.sh');
  assert.equal(kafka.trust, 'untrusted');
  assert.equal(kafka.installed, false);
});

test('external=never and offline both skip network tiers', async () => {
  const a = ecosystem(root, { routes });
  const r1 = await a.discovery.search('kafka consumer operations', { external: 'never' });
  assert.equal(a.fetchImpl.calls.length, 0);
  assert.ok(r1.tiers.some((t) => t.tier === 'skills.sh' && t.skipped));
  const b = ecosystem(root, { routes, offline: true });
  await b.discovery.search('kafka consumer operations');
  assert.equal(b.fetchImpl.calls.length, 0);
});

test('semantic ranking runs only when deterministic matching fails', async () => {
  let calls = 0;
  const semantic = async (_q, docs) => {
    calls++;
    return [{ id: docs.find((d) => d.id === 'pytest-helper').id, score: 0.9 }];
  };
  const { discovery } = ecosystem(root, { routes, semantic });
  await discovery.search('godot gdscript', { external: 'never', minResults: 1 });
  assert.equal(calls, 0);
  const r = await discovery.search('zzqx unrelated words', { external: 'never' });
  assert.equal(calls, 1);
  assert.equal(r.semanticUsed, true);
  assert.equal(r.results[0].id, 'pytest-helper');
});

test('repository classification distinguishes resource kinds', () => {
  const kinds = classifyTree([
    'skills/a/SKILL.md',
    'agents/reviewer.agent.md',
    'prompts/x.prompt.md',
    'instructions/py.instructions.md',
    '.claude-plugin/plugin.json',
    '.opencode/plugins/index.js',
    'mcp.json',
    'commands/do.md',
    'AGENTS.md',
  ]);
  assert.equal(kinds.skill.count, 1);
  assert.equal(kinds.agent.count, 1);
  assert.equal(kinds.prompt.count, 1);
  assert.equal(kinds.instructions.count, 2);
  assert.equal(kinds.plugin.count, 2);
  assert.equal(kinds.tool.count, 1);
  assert.equal(kinds.command.count, 1);
  assert.equal(kinds.layout.layout, 'openclaw');
});

test('Hermes and OpenClaw skill layouts are detected from the GitHub tree', () => {
  assert.equal(detectSkillLayout(['skills/research/arxiv/SKILL.md', 'skills/software/tdd/SKILL.md']).layout, 'hermes');
  assert.equal(detectSkillLayout(['skills/weather/SKILL.md', 'skills/github/SKILL.md']).layout, 'openclaw');
});

test('well-known index is queried only after local and catalogue tiers fall short', async () => {
  const sourcesFile = path.join(root, 'registry', 'sources.json');
  const sources = JSON.parse(fs.readFileSync(sourcesFile, 'utf8'));
  const previous = sources.external.wellKnown;
  sources.external.wellKnown = { enabled: true, origins: ['https://skills.example'] };
  fs.writeFileSync(sourcesFile, JSON.stringify(sources));
  const wellKnownRoutes = {
    ...routes,
    'https://skills.example/.well-known/agent-skills/index.json': {
      $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
      skills: [{ name: 'kafka-ops', type: 'skill-md', description: 'Use when operating Kafka consumers, partitions and lag monitoring.', url: '/.well-known/agent-skills/kafka-ops/SKILL.md', digest: 'sha256:abc' }],
    },
  };
  const localHit = ecosystem(root, { routes: wellKnownRoutes });
  await localHit.discovery.search('godot gdscript scenes', { minResults: 1 });
  assert.equal(localHit.fetchImpl.calls.some((u) => u.includes('.well-known')), false);

  const miss = ecosystem(root, { routes: wellKnownRoutes });
  const r = await miss.discovery.search('kafka consumer operations', { minResults: 1, exhaustive: true });
  assert.ok(miss.fetchImpl.calls.some((u) => u.includes('/.well-known/agent-skills/index.json')));
  assert.ok(r.results.some((x) => x.tier === 'well-known' && x.name === 'kafka-ops'));
  sources.external.wellKnown = previous;
  fs.writeFileSync(sourcesFile, JSON.stringify(sources));
});
