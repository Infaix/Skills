import crypto from 'node:crypto';

// In memory only. Saving to disk cost ~50 ms on every new task and saved ~75 ms
// on an exact repeat in a later process, which is rare.
const MEMORY = new Map();
const MAX_ENTRIES = 80;

const slot = (root, key) => `${root}\n${key}`;

export function routeCacheKey(parts) {
  return crypto.createHash('sha1').update(JSON.stringify(parts)).digest('hex');
}

export function readRouteCache(root, key) {
  const hit = MEMORY.get(slot(root, key));
  return hit ? structuredClone(hit) : null;
}

export function writeRouteCache(root, key, value) {
  MEMORY.set(slot(root, key), structuredClone(value));
  if (MEMORY.size > MAX_ENTRIES) MEMORY.delete(MEMORY.keys().next().value);
}

export function clearRouteCache() {
  MEMORY.clear();
}
