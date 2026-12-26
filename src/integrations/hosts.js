import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFrontmatter } from '../core/frontmatter.js';
import { installOpenCode, openCodeStatus } from './opencode/install.js';

export const HOSTS = ['cursor', 'opencode', 'claude-code', 'infaixcode'];

const CLI = (root) => path.join(root, 'src', 'cli.js');

function hostBase(host, scope, dir) {
  if (host === 'cursor') {
    return scope === 'global' ? path.join(os.homedir(), '.cursor') : path.join(dir, '.cursor');
  }
  if (host === 'claude-code') {
    return scope === 'global' ? path.join(os.homedir(), '.claude') : path.join(dir, '.claude');
  }
  if (host === 'opencode') {
    return scope === 'global'
      ? path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'opencode')
      : path.join(dir, '.opencode');
  }
  if (host === 'infaixcode') {
    return scope === 'global' ? path.join(os.homedir(), '.infaix', 'hosts', 'infaixcode') : path.join(dir, '.infaix', 'hosts', 'infaixcode');
  }
  throw new Error(`Unknown host "${host}". Use ${HOSTS.join(', ')}.`);
}

function skillDest(host, scope, dir) {
  const base = hostBase(host, scope, dir);
  if (host === 'infaixcode') return path.join(base, 'infaix-router');
  return path.join(base, 'skills', 'infaix-router');
}

function copySkill(root, dest) {
  const src = path.join(root, 'skills', 'official', 'infaix-router');
  fs.mkdirSync(dest, { recursive: true });
  const written = [];
  const walk = (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const a = path.join(from, entry.name);
      const b = path.join(to, entry.name);
      if (entry.isDirectory()) walk(a, b);
      else {
        let content = fs.readFileSync(a, 'utf8');
        if (entry.name === 'SKILL.md') {
          const cli = `node "${CLI(root)}"`;
          content = content.replaceAll('{{INFAIX_CLI}}', () => cli);
        }
        fs.writeFileSync(b, content);
        written.push(b);
      }
    }
  };
  walk(src, dest);
  return written;
}

export function installHost({ root, host, scope = 'project', dir = process.cwd() }) {
  if (!HOSTS.includes(host)) throw new Error(`Unknown host "${host}". Use ${HOSTS.join(', ')}.`);
  const dest = skillDest(host, scope, dir);
  const written = copySkill(root, dest);
  let extra = null;
  if (host === 'opencode') extra = installOpenCode({ root, scope, dir });
  const notes = {
    cursor: 'Cursor loads project skills from .cursor/skills. Only infaix-router is installed; other skills stay behind the CLI router.',
    'claude-code': 'Claude Code loads project skills from .claude/skills. Only infaix-router is installed; other skills stay behind the CLI router.',
    opencode: extra?.note || 'OpenCode plugin installed. Native host skills are left untouched.',
    infaixcode: 'InfaixCode has no published skill path yet. This portable fallback can be copied into the host skill directory when that path is published. No InfaixCode tool names are assumed.',
  };
  return { host, scope, dest, written: extra ? [...written, ...extra.written] : written, note: notes[host] };
}

export function hostStatus({ root, dir = process.cwd() }) {
  const check = (host, scope) => {
    const dest = skillDest(host, scope, dir);
    const skill = path.join(dest, 'SKILL.md');
    const present = fs.existsSync(skill);
    let cliFilled = false;
    let current = false;
    if (present) {
      const text = fs.readFileSync(skill, 'utf8');
      cliFilled = text.includes('cli.js') && !text.includes('{{INFAIX_CLI}}');
      // False after the registry moved: the installed copy points somewhere else.
      current = text.includes(CLI(root));
    }
    return { dest, router: present, cliFilled, current };
  };
  return {
    root,
    cursor: { project: check('cursor', 'project'), global: check('cursor', 'global') },
    'claude-code': { project: check('claude-code', 'project'), global: check('claude-code', 'global') },
    opencode: { ...openCodeStatus({ root, dir }), projectSkill: check('opencode', 'project'), globalSkill: check('opencode', 'global') },
    infaixcode: { project: check('infaixcode', 'project'), global: check('infaixcode', 'global') },
  };
}

export function renderRouterSkill(root) {
  const file = path.join(root, 'skills', 'official', 'infaix-router', 'SKILL.md');
  const raw = fs.readFileSync(file, 'utf8');
  const { body } = parseFrontmatter(raw);
  return body.replaceAll('{{INFAIX_CLI}}', () => `node "${CLI(root)}"`).trim();
}
