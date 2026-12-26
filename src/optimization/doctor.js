import fs from 'node:fs';
import path from 'node:path';
import { readJson } from '../core/paths.js';
import { scanSkillDir } from '../security/scanner.js';
import { hostStatus } from '../integrations/hosts.js';

const RANK = { ok: 0, warn: 1, error: 2 };

const signature = (skills) => JSON.stringify(skills.map((s) => [s.id, s.path, s.version, s.collection, s.description]).sort((a, b) => String(a[0]).localeCompare(b[0])));

/** Read-only health check of one registry: nothing is rewritten or fixed. */
export function runDoctor(eco, { projectDir = process.cwd() } = {}) {
  const { root, registry } = eco;
  const checks = [];
  const add = (name, status, message, fix) => checks.push({ name, status, message, ...(fix ? { fix } : {}) });

  const stored = readJson(registry.indexFile, null);
  const live = registry.rebuild({ write: false });
  if (!stored?.skills) add('index', 'warn', 'registry/index.json is missing', 'infaix-skills index');
  else if (signature(stored.skills) !== signature(live.skills)) add('index', 'warn', 'registry/index.json does not match the skills on disk', 'infaix-skills index');
  else add('index', 'ok', `${live.count} skills indexed`);

  const invalid = live.problems.filter((p) => p.errors.length);
  if (invalid.length) add('metadata', 'error', invalid.map((p) => `${p.id}: ${p.errors.join(', ')}`).join('; '), 'infaix-skills validate');
  else add('metadata', 'ok', 'no metadata errors');

  try {
    // Moved and missing skills first: they are rarer than edits and must not hide in "and N more".
    const weight = (d) => (d.missing ? 0 : d.moved ? 1 : 2);
    const drift = eco.manager
      .drift()
      .sort((a, b) => weight(a) - weight(b))
      .map((d) => `${d.id}: ${d.missing ? 'directory missing' : d.moved ? `moved ${d.moved.from} -> ${d.moved.to} outside the manager` : 'files changed since install'}`);
    const shown = drift.slice(0, 5).join('; ') + (drift.length > 5 ? `; and ${drift.length - 5} more` : '');
    if (drift.length) add('lockfile', 'warn', `${drift.length} drifted from the lockfile (update will refuse edited ones): ${shown}`, 'infaix-skills relock --all to review, then relock <id> --yes to keep edits, or rollback <id>');
    else add('lockfile', 'ok', 'installed files match the lockfile');
  } catch (err) {
    add('lockfile', 'error', err.message);
  }

  const blocked = [];
  let review = 0;
  for (const s of live.skills) {
    if (s.collection === 'quarantine') continue;
    const { verdict } = scanSkillDir(path.join(root, s.path));
    if (verdict === 'block') blocked.push(s.id);
    else if (verdict === 'review') review++;
  }
  if (blocked.length) add('security', 'error', `blocked skills cannot be loaded: ${blocked.join(', ')}`, 'infaix-skills scan <id>');
  else add('security', 'ok', `no blocked skills${review ? `; ${review} carry findings worth a review` : ''}`);

  const hosts = hostStatus({ root, dir: projectDir });
  const installed = [];
  const broken = [];
  for (const host of ['cursor', 'claude-code', 'opencode', 'infaixcode']) {
    const scopes = host === 'opencode' ? { project: hosts.opencode.projectSkill, global: hosts.opencode.globalSkill } : hosts[host];
    for (const [scope, state] of Object.entries(scopes)) {
      if (!state.router) continue;
      (state.cliFilled ? installed : broken).push(`${host} (${scope})`);
    }
  }
  if (broken.length) add('hosts', 'warn', `router skill has no CLI path: ${broken.join(', ')}`, 'infaix-skills host install --host <host>');
  else add('hosts', 'ok', installed.length ? `router installed for ${installed.join(', ')}` : 'router skill not installed for any host');

  const status = checks.reduce((worst, c) => (RANK[c.status] > RANK[worst] ? c.status : worst), 'ok');
  return { status, checks };
}

export function renderDoctor(report) {
  const lines = report.checks.map((c) => `${c.status.padEnd(5)} ${c.name}: ${c.message}${c.fix ? `\n      fix: ${c.fix}` : ''}`);
  return [...lines, `Overall: ${report.status}`].join('\n');
}
