import fs from 'node:fs';
import path from 'node:path';
import { statePaths } from '../core/paths.js';

export function logSecurityEvent(root, event) {
  const file = statePaths(root).security;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const entry = { at: new Date().toISOString(), ...event };
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
  return entry;
}

export function readSecurityEvents(root, { limit = 50 } = {}) {
  const file = statePaths(root).security;
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null; // one torn write must not hide the rest of the log
      }
    })
    .filter(Boolean)
    .slice(-limit);
}
