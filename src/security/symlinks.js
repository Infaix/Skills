import fs from 'node:fs';
import path from 'node:path';

export function findSymlinks(dir) {
  const found = [];
  if (!fs.existsSync(dir)) return found;
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(current, entry.name);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) {
        found.push(path.relative(dir, full).split(path.sep).join('/'));
        continue;
      }
      if (stat.isDirectory()) walk(full);
    }
  };
  const rootStat = fs.lstatSync(dir);
  if (rootStat.isSymbolicLink()) found.push('.');
  else walk(dir);
  return found;
}

export function assertNoSymlinks(dir) {
  const links = findSymlinks(dir);
  if (links.length) {
    throw new Error(`Skill directory contains symlink(s): ${links.join(', ')}`);
  }
}
