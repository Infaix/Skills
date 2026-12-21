import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createEcosystem } from '../src/index.js';
import { HttpClient } from '../src/core/http.js';
import { REPO_ROOT } from '../src/core/paths.js';
import { makeRoot, ecosystem, cleanup } from './helpers.js';

const offlineHttp = new HttpClient({ cacheDir: null, offline: true });

test('UI plus UX selects both the frontend and UX skills', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  const result = await eco.router.route('design the UI and UX for a settings page', {
    external: 'never',
    cache: false,
    project: { traits: [] },
  });
  const ids = result.selected.map((s) => s.id);
  assert.ok(ids.includes('frontend-components'), ids.join(','));
  assert.ok(ids.includes('ux-analysis'), ids.join(','));
  assert.ok(!ids.includes('roblox-development'));
  assert.ok(!ids.includes('godot-development'));
});

test('REST plus integration tests still forbids engine skills', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  const result = await eco.router.route('add a REST endpoint with integration tests', {
    external: 'never',
    cache: false,
    project: { traits: [] },
  });
  const ids = result.selected.map((s) => s.id);
  assert.ok(ids.includes('api-design'), ids.join(','));
  assert.ok(ids.includes('integration-testing'), ids.join(','));
  assert.ok(!ids.includes('roblox-development'));
  assert.ok(!ids.includes('godot-development'));
});

test('naming approved ponytail routes it from metadata', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  const result = await eco.router.route('use ponytail to keep the implementation minimal', {
    external: 'never',
    cache: false,
    project: { traits: [] },
  });
  assert.equal(result.outcome, 'ROUTE');
  assert.ok(result.selected.some((s) => s.id === 'ponytail'), result.selected.map((s) => s.id).join(','));
});

test('pytest unit tests keep the official unit-testing skill', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  const result = await eco.router.route('Write unit tests for the invoice parser with pytest', {
    external: 'never',
    cache: false,
    project: { traits: [] },
  });
  const ids = result.selected.map((s) => s.id);
  assert.equal(result.outcome, 'ROUTE');
  assert.ok(ids.includes('unit-testing'), ids.join(','));
  assert.ok(!ids.includes('tdd'), ids.join(','));
  assert.ok(!ids.includes('test-driven-development'), ids.join(','));
});

test('Godot jump stays on godot-development unless C# is named', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  const jump = await eco.router.route('Fix the Godot CharacterBody2D jump velocity', {
    external: 'never',
    cache: false,
    project: { traits: [] },
  });
  const jumpIds = jump.selected.map((s) => s.id);
  assert.equal(jump.outcome, 'ROUTE');
  assert.ok(jumpIds.includes('godot-development'), jumpIds.join(','));
  assert.ok(!jumpIds.includes('godot-csharp'), jumpIds.join(','));

  const csharp = await eco.router.route('Fix the Godot C# CharacterBody2D jump velocity', {
    external: 'never',
    cache: false,
    project: { traits: [] },
  });
  const csharpIds = csharp.selected.map((s) => s.id);
  assert.ok(csharpIds.includes('godot-csharp'), csharpIds.join(','));
  assert.ok(csharpIds.includes('godot-development'), csharpIds.join(','));
});

test('TDD, brainstorming and Roblox networking route from task metadata', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  const tdd = await eco.router.route('use tdd to implement the invoice parser', {
    external: 'never',
    cache: false,
    project: { traits: [] },
  });
  assert.ok(tdd.selected.some((s) => s.id === 'tdd'), tdd.selected.map((s) => s.id).join(','));

  const brainstorm = await eco.router.route('brainstorm a settings page before building it', {
    external: 'never',
    cache: false,
    project: { traits: [] },
  });
  assert.ok(brainstorm.selected.some((s) => s.id === 'brainstorming'), brainstorm.selected.map((s) => s.id).join(','));

  const networking = await eco.router.route('Add a Roblox RemoteEvent with server-side anti-exploit checks', {
    external: 'never',
    cache: false,
    project: { traits: [] },
  });
  const netIds = networking.selected.map((s) => s.id);
  assert.ok(netIds.includes('roblox-networking'), netIds.join(','));
  assert.ok(netIds.includes('roblox-development'), netIds.join(','));
});

test('GitHub skill search still looks beyond installed skills when routing finds a gap', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  const result = await eco.router.route('find a GitHub skill for terratest module testing', {
    external: 'auto',
    cache: false,
    inspect: true,
    project: { traits: [] },
  });
  assert.ok(result.capabilities.some((c) => c.id === 'skill-routing'), JSON.stringify(result.capabilities));
  assert.ok(!result.selected.some((s) => s.id === 'cloud-infrastructure'));
  for (const suggestion of result.suggestions.external) {
    const text = `${suggestion.id} ${suggestion.description || ''}`.toLowerCase();
    assert.ok(/terra|terratest|terraform/.test(text), `unrelated suggestion: ${text}`);
  }
  assert.ok(result.suggestions.external.length || result.suggestions.generate, JSON.stringify(result.suggestions));
});

const gapRoot = makeRoot({
  skills: [
    {
      id: 'api-design',
      description: 'Use when designing REST APIs, endpoints and request contracts.',
      meta: { category: 'development', capabilities: ['api-design'] },
    },
    {
      id: 'ponytail',
      collection: 'quarantine',
      description: 'Use when keeping an implementation minimal and avoiding over-engineering.',
      meta: { category: 'development', capabilities: ['refactoring'] },
    },
  ],
});
after(() => cleanup(gapRoot));

test('remaining approved specialists route from metadata and keep official defaults', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  const workers = await eco.router.route('Configure a Cloudflare Worker with wrangler', { external: 'never', cache: false, project: { traits: [] } });
  assert.ok(workers.selected.some((s) => s.id === 'workers-best-practices'), workers.selected.map((s) => s.id).join(','));

  const graph = await eco.router.route('Build a graphify knowledge graph of this codebase', { external: 'never', cache: false, project: { traits: [] } });
  assert.ok(graph.selected.some((s) => s.id === 'graphify'), graph.selected.map((s) => s.id).join(','));
  const tight = await eco.router.route('Build a graphify knowledge graph of this codebase', { external: 'never', cache: false, budgetTokens: 1000, project: { traits: [] } });
  assert.ok(!tight.selected.some((s) => s.id === 'graphify'));
  assert.ok((tight.budget?.dropped || []).some((d) => d.id === 'graphify'));

  const cli = await eco.router.route('Use playwright-cli to open the checkout page', { external: 'never', cache: false, project: { traits: [] } });
  assert.ok(cli.selected.some((s) => s.id === 'playwright-cli'), cli.selected.map((s) => s.id).join(','));

  const plan = await eco.router.route('Write a plan for the invoice export work', { external: 'never', cache: false, project: { traits: [] } });
  assert.ok(plan.selected.some((s) => s.id === 'writing-plans'), plan.selected.map((s) => s.id).join(','));

  const verify = await eco.router.route('Run verification before completion and require evidence before assertions', { external: 'never', cache: false, project: { traits: [] } });
  assert.ok(verify.selected.some((s) => s.id === 'verification-before-completion'), verify.selected.map((s) => s.id).join(','));

  const debug = await eco.router.route('Use systematic debugging on the failing invoice parser', { external: 'never', cache: false, project: { traits: [] } });
  assert.ok(debug.selected.some((s) => s.id === 'systematic-debugging'), debug.selected.map((s) => s.id).join(','));

  const axe = await eco.router.route('Run axe-core against the signup form', { external: 'never', cache: false, project: { traits: [] } });
  assert.ok(axe.selected.some((s) => s.id === 'accessibility-engineering'), axe.selected.map((s) => s.id).join(','));

  const wcag = await eco.router.route('Audit the signup flow for WCAG accessibility and keyboard navigation', { external: 'never', cache: false, project: { traits: [] } });
  assert.ok(wcag.selected.some((s) => s.id === 'accessibility-audit'), wcag.selected.map((s) => s.id).join(','));
  assert.ok(!wcag.selected.some((s) => s.id === 'accessibility-engineering'));
});

test('named quarantined skills stay unroutable even when they match the task', async () => {
  const { router } = ecosystem(gapRoot);
  const result = await router.route('use ponytail to keep the implementation minimal', {
    external: 'never',
    cache: false,
    project: { traits: [] },
  });
  assert.equal(result.selected.some((s) => s.id === 'ponytail'), false);
  assert.ok((result.suggestions.approval || []).some((s) => s.id === 'ponytail'));
});

test('newly imported third-party skills route from plain task wording', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  const cases = [
    ['make this AI-sounding paragraph read more human', 'humanizer'],
    ['design a landing page for my startup', 'hallmark'],
    ['what are people saying about Bun in the last 30 days', 'last30days'],
    ['scrape product prices from this website', 'scrapling-official'],
    ['draw a sequence diagram of the login flow', 'diagram-design'],
    ['decompile this electron app', 'reverse-engineer-anything'],
    ['audit this codebase for bloat', 'ponytail-audit'],
  ];
  for (const [task, id] of cases) {
    const result = await eco.router.route(task, { external: 'never', cache: false, project: { traits: [] } });
    const ids = result.selected.map((s) => s.id);
    assert.ok(ids.includes(id), `${task} -> ${result.outcome} ${ids.join(',')}`);
  }
  const taste = await eco.router.route('use taste to extract design tokens from stripe.com', { external: 'never', cache: false, project: { traits: [] } });
  assert.equal(taste.selected.some((s) => s.id === 'taste'), false);
  assert.ok((taste.suggestions.approval || []).some((s) => s.id === 'taste'));
});

test('trivial tasks with no matching skill metadata still skip routing', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  const result = await eco.router.route('what is this variable for?', { external: 'never', cache: false, project: { traits: [] } });
  assert.equal(result.outcome, 'NO_ROUTE');
  assert.equal(result.selected.length, 0);
});

test('Unity and Unreal tasks route to their engine skills and leave Godot alone', async () => {
  const eco = createEcosystem({ root: REPO_ROOT, projectDir: REPO_ROOT, http: offlineHttp });
  const cases = [
    ['add a NavMeshAgent so the unity enemy chases the player', 'unity-navmesh'],
    ['my unreal behavior tree AI just stands there', 'unreal-behavior-trees'],
    ['package the unreal shipping build', 'unreal-packaging'],
  ];
  for (const [task, id] of cases) {
    const result = await eco.router.route(task, { external: 'never', cache: false, project: { traits: [] } });
    const ids = result.selected.map((s) => s.id);
    assert.ok(ids.includes(id), `${task} -> ${result.outcome} ${ids.join(',')}`);
    assert.ok(!ids.includes('godot-development'), `${task} -> ${ids.join(',')}`);
  }
  const godot = await eco.router.route('write a godot multiplayer lobby', { external: 'never', cache: false, project: { traits: [] } });
  assert.ok(!godot.selected.some((s) => /^(unity|unreal)-/.test(s.id)), godot.selected.map((s) => s.id).join(','));
});
