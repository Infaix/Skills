import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import plugin, { InfaixSkillsPlugin } from '../src/integrations/opencode/plugin.js';
import { installOpenCode } from '../src/integrations/opencode/install.js';
import { REPO_ROOT } from '../src/core/paths.js';

function mockV2(options = {}, { legacy = false } = {}) {
  const added = [];
  const draft = legacy ? { source: (s) => added.push(s), list: () => added } : { add: (s) => added.push(s), list: () => added };
  return { added, ctx: { options, skill: { transform: async (cb) => cb(draft), reload: async () => {} } } };
}

test('V2 setup registers only the router skill by default, with the CLI path filled in', async () => {
  const { added, ctx } = mockV2();
  await plugin.setup(ctx);
  assert.deepEqual(added.map((s) => s.id), ['infaix-router']);
  assert.ok(!added[0].content.includes('{{INFAIX_CLI}}'));
  assert.match(added[0].content, /cli\.js" route/);
  assert.ok(fs.existsSync(added[0].path));
});

test('V2 setup with exposure "installed" registers approved skills only', async () => {
  const { added, ctx } = mockV2({ exposure: 'installed' });
  await plugin.setup(ctx);
  assert.ok(added.length >= 40);
  for (const s of added) assert.ok(s.id && s.name && s.description && s.content && s.path);
});

test('V2 setup falls back to legacy draft.source API', async () => {
  const { added, ctx } = mockV2({}, { legacy: true });
  await plugin.setup(ctx);
  assert.equal(added[0].type, 'embedded');
  assert.equal(added[0].skill.name, 'infaix-router');
});

test('setup is a no-op on hosts without the skill domain and never throws on rejection', async () => {
  await plugin.setup({});
  const ctx = { options: {}, skill: { transform: async (cb) => cb({ add: () => { throw new Error('schema mismatch'); } }) } };
  await plugin.setup(ctx);
});

test('V1 server: config hook adds skill paths only for exposure "installed"', async () => {
  const hooks = await InfaixSkillsPlugin({ directory: REPO_ROOT }, { exposure: 'installed' });
  const config = {};
  await hooks.config(config);
  assert.ok(config.skills.paths.some((p) => p.endsWith(path.join('skills', 'official'))));
  assert.ok(!config.skills.paths.some((p) => /experimental|quarantine/.test(p)));

  const routerOnly = await InfaixSkillsPlugin({ directory: REPO_ROOT }, {});
  const c2 = {};
  await routerOnly.config(c2);
  assert.deepEqual(c2.skills.paths, []);
  assert.equal(typeof routerOnly.tool, 'object');
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-oc-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('installer writes a plugin shim and commands without touching opencode.json', () => {
  fs.mkdirSync(path.join(tmp, '.opencode'), { recursive: true });
  fs.writeFileSync(path.join(tmp, '.opencode', 'opencode.json'), '{"keep":true}');
  const r = installOpenCode({ root: REPO_ROOT, scope: 'project', dir: tmp });
  assert.ok(fs.readFileSync(path.join(tmp, '.opencode', 'plugins', 'infaix-skills.js'), 'utf8').includes('plugin.js'));
  assert.ok(fs.existsSync(path.join(tmp, '.opencode', 'command', 'skills-route.md')));
  assert.equal(fs.readFileSync(path.join(tmp, '.opencode', 'opencode.json'), 'utf8'), '{"keep":true}');
  assert.ok(r.written.length >= 2);
});
