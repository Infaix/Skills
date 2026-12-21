import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeRoot, ecosystem, cleanup, writeSkill } from './helpers.js';
import { GitHubSource } from '../src/discovery/sources/github.js';
import { checkLicence } from '../src/security/scanner.js';
import { validateSkillMeta } from '../src/core/schema.js';
import { importHostFeedback, HOST_FEEDBACK } from '../src/integrations/feedback-hook.js';
import { normalizeCatalogSkill, refreshCatalog } from '../src/discovery/catalog.js';
import { REPO_ROOT } from '../src/core/paths.js';

const root = makeRoot({
  skills: [{ id: 'alpha', meta: { category: 'testing', capabilities: ['unit-testing'], license: 'MIT' } }],
});
after(() => cleanup(root));

test('a sidecar-free skill with metadata.infaix validates and indexes', () => {
  const dir = path.join(root, 'skills', 'official', 'sidecar-free');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'SKILL.md'),
    [
      '---',
      'name: sidecar-free',
      'description: Use when testing sidecar-optional Infaix metadata stored in the spec metadata map.',
      'license: MIT',
      'metadata:',
      '  infaix: \'{"version":"1.2.0","category":"testing","capabilities":["unit-testing"],"summary":"Sidecar-free fixture."}\'',
      '---',
      '',
      '# sidecar-free',
      '',
      '## When to use',
      '',
      '- fixture',
      '',
    ].join('\n'),
  );
  const { registry } = ecosystem(root);
  const meta = registry.get('sidecar-free');
  assert.equal(meta.version, '1.2.0');
  assert.equal(meta.category, 'testing');
  assert.deepEqual(meta.capabilities, ['unit-testing']);
  assert.equal(meta.license, 'MIT');
  assert.equal(validateSkillMeta(meta).valid, true);
  const row = registry.level0([meta], { record: false })[0];
  assert.equal(row.version, '1.2.0');
  assert.equal(row.trust, 'trusted');
});

test('skill.json still overrides metadata.infaix when both exist', () => {
  writeSkill(root, 'official', 'sidecar-wins', {
    description: 'Use when testing that a skill.json sidecar still wins over metadata.infaix fields.',
    meta: { category: 'debugging', capabilities: ['root-cause-analysis'], version: '2.0.0' },
  });
  const file = path.join(root, 'skills', 'official', 'sidecar-wins', 'SKILL.md');
  const text = fs.readFileSync(file, 'utf8').replace(
    '---\n',
    '---\nmetadata:\n  infaix: \'{"version":"0.0.1","category":"testing","capabilities":["unit-testing"]}\'\n',
  );
  fs.writeFileSync(file, text);
  const { registry } = ecosystem(root);
  const meta = registry.get('sidecar-wins');
  assert.equal(meta.version, '2.0.0');
  assert.equal(meta.category, 'debugging');
});

test('catalogue metadata records a declared licence or undeclared, never the repo licence as the skill licence', async () => {
  const github = new GitHubSource({
    http: {
      get: async () => '---\nname: remote-skill\ndescription: Use when testing catalogue licence capture for skills that omit a licence field.\n---\n# Remote\n',
    },
  });
  const undeclared = await github.skillMeta('acme/skills', 'main', 'skills/remote-skill/SKILL.md', { size: 180, license: 'MIT' });
  assert.equal(undeclared.license, 'undeclared');
  assert.equal(undeclared.source.repoLicense, 'MIT');
  assert.equal(checkLicence(undeclared.license).compatible, false);
  assert.equal(checkLicence('undeclared').status, 'unknown');

  const declared = new GitHubSource({
    http: {
      get: async () => '---\nname: licensed-skill\ndescription: Use when testing catalogue licence capture for skills that declare MIT.\nlicense: MIT\n---\n# Licensed\n',
    },
  });
  const mit = await declared.skillMeta('acme/skills', 'main', 'skills/licensed-skill/SKILL.md', { size: 180, license: 'Apache-2.0' });
  assert.equal(mit.license, 'MIT');
  assert.equal(normalizeCatalogSkill({ id: 'x', license: null }).license, 'undeclared');
});

test('catalogue refresh keeps previous skills when a repository harvest fails', async () => {
  const catalogRoot = makeRoot({
    catalog: [
      {
        id: 'acme/skills/keep-me',
        name: 'keep-me',
        description: 'Use when testing that a failed catalogue refresh keeps previously harvested skills.',
        license: 'MIT',
        source: { type: 'github', repo: 'acme/skills', ref: 'main', path: 'skills/keep-me' },
      },
    ],
  });
  fs.writeFileSync(
    path.join(catalogRoot, 'registry', 'sources.json'),
    JSON.stringify({ approved: [{ repo: 'acme/skills', kind: 'skill-collection' }], localPaths: [], external: {} }),
  );
  const catalog = await refreshCatalog({
    root: catalogRoot,
    github: { harvest: async () => { throw new Error('GET failed: 403'); } },
  });
  assert.equal(catalog.count, 1);
  assert.equal(catalog.skills[0].id, 'acme/skills/keep-me');
  assert.match(catalog.repositories['acme/skills'].error, /403/);
  cleanup(catalogRoot);
});

test('export copies THIRD_PARTY_NOTICES and names it in attribution', () => {
  const { manager } = ecosystem(root);
  const notices = path.join(root, 'skills', 'official', 'alpha', 'THIRD_PARTY_NOTICES');
  fs.writeFileSync(notices, 'Includes upstream snippets under MIT.\n');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-export-notices-'));
  const exported = manager.export('alpha', out);
  assert.equal(exported.notices, 'THIRD_PARTY_NOTICES');
  assert.equal(fs.readFileSync(path.join(exported.dest, 'THIRD_PARTY_NOTICES'), 'utf8'), 'Includes upstream snippets under MIT.\n');
  assert.match(fs.readFileSync(path.join(exported.dest, 'ATTRIBUTION.md'), 'utf8'), /Third-party notices: THIRD_PARTY_NOTICES/);
  cleanup(out);
});

test('host feedback hooks record traces without routing or trust logic', () => {
  const { feedback } = ecosystem(root);
  const recorded = importHostFeedback(
    feedback,
    JSON.stringify({ task: 'add unit tests for the parser', skills: ['alpha'], success: true, host: 'cursor' }),
    { host: 'cursor' },
  );
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].task, 'add unit tests for the parser');
  assert.deepEqual(recorded[0].skills, ['alpha']);
  assert.equal(HOST_FEEDBACK.infaixcode.via, 'cli');
  assert.equal(HOST_FEEDBACK.opencode.tool, 'infaix_feedback');
  assert.ok(!JSON.stringify(HOST_FEEDBACK).includes('skill_view'));

  const file = path.join(root, 'cursor-event.json');
  fs.writeFileSync(file, JSON.stringify({ prompt: 'review the licence of this import', skills: ['licence-audit'], succeeded: true }));
  const cli = spawnSync(process.execPath, [path.join(REPO_ROOT, 'src', 'cli.js'), 'feedback', 'hook', file, '--host', 'cursor', '--root', root, '--json'], {
    encoding: 'utf8',
  });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).imported, 1);
});

test('OpenCode plugin source exposes optional feedback and benchmark tools', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'src', 'integrations', 'opencode', 'plugin.js'), 'utf8');
  assert.match(src, /infaix_feedback:/);
  assert.match(src, /infaix_bench:/);
  assert.match(src, /analyseRuns/);
});
