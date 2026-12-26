import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function expandHome(p) {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function resolveRoot(root) {
  return path.resolve(expandHome(root || process.env.INFAIX_SKILLS_ROOT || REPO_ROOT));
}

// All mutable runtime state (cache, lockfile, feedback, backups) lives under
// <root>/.infaix so a registry root is self-contained and easy to reset.
export function statePaths(root) {
  const base = path.join(resolveRoot(root), '.infaix');
  return {
    base,
    cache: path.join(base, 'cache'),
    backups: path.join(base, 'backups'),
    lock: path.join(base, 'infaix.lock.json'),
    feedback: path.join(base, 'feedback.jsonl'),
    approvals: path.join(base, 'approvals.jsonl'),
    security: path.join(base, 'security.jsonl'),
  };
}

// Resolves a skill-relative path and refuses anything that escapes `baseDir`.
export function resolveInside(baseDir, relativePath) {
  if (relativePath == null || relativePath === '') return null;
  const rel = String(relativePath);
  if (path.isAbsolute(rel)) return null;
  if (rel.split(/[\\/]/).includes('..')) return null;
  const base = path.resolve(baseDir);
  const resolved = path.resolve(base, rel);
  const prefix = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
  if (resolved !== base && !resolved.startsWith(prefix)) return null;
  return resolved;
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Antivirus and indexers hold Windows files briefly, so a refused rename is retried.
export function renameWithRetry(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      return fs.renameSync(from, to);
    } catch (err) {
      if (attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * attempt);
    }
  }
}

// Written beside the target then renamed, so readers never see half a file.
export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
    renameWithRetry(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// Reads only the head of a file; frontmatter never needs the full body.
export function readHead(file, bytes = 8192) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}
