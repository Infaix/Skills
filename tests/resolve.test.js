import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRoot, ecosystem, cleanup } from './helpers.js';
import { resolveSkills } from '../src/router/resolve.js';

const catalog = [
  {
    id: 'acme/skills/terratest-modules',
    name: 'terratest-modules',
    description: 'Use when writing terratest module tests for Terraform infrastructure.',
    category: 'infrastructure',
    capabilities: ['cloud-infrastructure'],
    tags: ['terratest', 'terraform'],
    source: { type: 'github', repo: 'acme/skills', ref: 'main', path: 'skills/terratest-modules', license: 'MIT' },
    license: 'MIT',
    trust: 'untrusted',
    installed: false,
  },
];

const root = makeRoot({
  skills: [
    {
      id: 'infaix-router',
      description: 'Use when deciding which skills a task needs before loading any of them.',
      meta: { category: 'skill-ecosystem', capabilities: ['skill-routing'] },
    },
    {
      id: 'cloud-infrastructure',
      description: 'Use when writing Terraform or other infrastructure as code for cloud resources.',
      meta: { category: 'infrastructure', capabilities: ['cloud-infrastructure'] },
    },
  ],
  catalog,
});
after(() => cleanup(root));

const routes = {
  'skills.sh/api/search': { skills: [] },
  'api.github.com/search/repositories': {
    items: [
      {
        full_name: 'gruntwork-io/terratest',
        name: 'terratest',
        description: 'Terratest is a Go library that makes it easier to write automated tests for Terraform.',
        default_branch: 'master',
        html_url: 'https://github.com/gruntwork-io/terratest',
        license: { spdx_id: 'Apache-2.0' },
        pushed_at: '2026-01-01T00:00:00Z',
        stargazers_count: 7000,
      },
    ],
  },
};

test('resolve searches catalogue then GitHub, evaluates, and never installs', async () => {
  const eco = ecosystem(root, { routes });
  const before = eco.registry.all().map((s) => s.id).sort();
  const result = await resolveSkills(eco, 'find a GitHub skill for terratest module testing', {
    external: 'auto',
    project: { traits: [] },
  });
  assert.equal(result.installed, false);
  assert.deepEqual(result.swarm.roles, ['search', 'evaluate', 'recommend']);
  assert.ok(result.swarm.search.results.some((r) => r.id === 'acme/skills/terratest-modules' || r.tier === 'github'));
  assert.ok(result.swarm.evaluate.candidates.length >= 1);
  assert.ok(result.swarm.recommend.actions.every((a) => !/install now|auto-install/i.test(a.action)));
  assert.ok(result.swarm.recommend.actions.some((a) => /inspect|approve|generate/.test(a.action)));
  assert.deepEqual(eco.registry.all().map((s) => s.id).sort(), before);
  assert.equal(fs.existsSync(path.join(root, 'skills', 'third-party', 'terratest-modules')), false);
});

test('resolve recommends generation only when search finds nothing suitable', async () => {
  const empty = makeRoot({
    skills: [
      {
        id: 'infaix-router',
        description: 'Use when deciding which skills a task needs before loading any of them.',
        meta: { category: 'skill-ecosystem', capabilities: ['skill-routing'] },
      },
    ],
  });
  try {
    const eco = ecosystem(empty, { routes: { 'skills.sh/api/search': { skills: [] }, 'api.github.com/search/repositories': { items: [] } } });
    const result = await resolveSkills(eco, 'find a skill for quantum widget calibration', {
      external: 'auto',
      project: { traits: [] },
    });
    assert.equal(result.installed, false);
    assert.ok(result.swarm.recommend.actions.some((a) => /generate/.test(a.action)));
  } finally {
    cleanup(empty);
  }
});
