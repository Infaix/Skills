import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installHost, hostStatus, HOSTS } from '../src/integrations/hosts.js';
import { REPO_ROOT } from '../src/core/paths.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-host-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('supported hosts include Cursor, OpenCode, Claude Code and InfaixCode', () => {
  assert.deepEqual([...HOSTS].sort(), ['claude-code', 'cursor', 'infaixcode', 'opencode']);
});

test('Cursor host install writes only the router skill with the CLI path filled in', () => {
  const result = installHost({ root: REPO_ROOT, host: 'cursor', scope: 'project', dir: tmp });
  const skill = path.join(tmp, '.cursor', 'skills', 'infaix-router', 'SKILL.md');
  const hosts = path.join(tmp, '.cursor', 'skills', 'infaix-router', 'references', 'hosts.md');
  assert.ok(fs.existsSync(skill));
  assert.ok(fs.existsSync(hosts));
  const text = fs.readFileSync(skill, 'utf8');
  assert.match(text, /cli\.js/);
  assert.ok(!text.includes('{{INFAIX_CLI}}'));
  assert.equal(fs.existsSync(path.join(tmp, '.cursor', 'skills', 'api-design')), false);
  assert.ok(result.written.some((f) => f.endsWith('SKILL.md')));
});

test('Claude Code host install writes the router skill under .claude/skills', () => {
  installHost({ root: REPO_ROOT, host: 'claude-code', scope: 'project', dir: tmp });
  assert.ok(fs.existsSync(path.join(tmp, '.claude', 'skills', 'infaix-router', 'SKILL.md')));
});

test('InfaixCode host install uses a portable fallback path and invents no tool names', () => {
  const result = installHost({ root: REPO_ROOT, host: 'infaixcode', scope: 'project', dir: tmp });
  const skill = path.join(tmp, '.infaix', 'hosts', 'infaixcode', 'infaix-router', 'SKILL.md');
  assert.ok(fs.existsSync(skill));
  const text = fs.readFileSync(skill, 'utf8');
  assert.ok(!/infaixcode_route|infaix_code_load/.test(text));
  assert.match(result.note, /portable|fallback|published/i);
});

test('host status reports whether the router skill is present', () => {
  installHost({ root: REPO_ROOT, host: 'cursor', scope: 'project', dir: tmp });
  const status = hostStatus({ root: REPO_ROOT, dir: tmp });
  assert.equal(status.cursor.project.router, true);
});
