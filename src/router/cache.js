import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readJson, statePaths, writeJson } from '../core/paths.js';

const MEMORY = new Map();
const MAX_DISK = 80;

export function routeCacheKey(parts) {
  return crypto.createHash('sha1').update(JSON.stringify(parts)).digest('hex');
}

export function readRouteCache(root, key) {
  if (MEMORY.has(key)) return structuredClone(MEMORY.get(key));
  const file = path.join(statePaths(root).cache, 'routes.json');
  const disk = readJson(file, { entries: {} });
  const hit = disk.entries?.[key];
  if (!hit) return null;
  MEMORY.set(key, hit);
  return structuredClone(hit);
}

export function writeRouteCache(root, key, value) {
  const stored = structuredClone(value);
  MEMORY.set(key, stored);
  const file = path.join(statePaths(root).cache, 'routes.json');
  const disk = readJson(file, { entries: {} });
  disk.entries = disk.entries || {};
  disk.entries[key] = stored;
  const keys = Object.keys(disk.entries);
  if (keys.length > MAX_DISK) {
    for (const old of keys.slice(0, keys.length - MAX_DISK)) delete disk.entries[old];
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeJson(file, disk);
  } catch {
    // Cache writes are best-effort; routing must still succeed.
  }
}

export function clearRouteCache(root) {
  MEMORY.clear();
  const file = path.join(statePaths(root).cache, 'routes.json');
  try {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    // ignore
  }
}
