import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from '../core/frontmatter.js';
import { COLLECTIONS } from '../core/schema.js';
import { readJson, renameWithRetry as rename, statePaths, writeJson } from '../core/paths.js';
import { checkLicence, isTextFile, scanFiles, scanSkillDir } from '../security/scanner.js';
import { assertNoSymlinks } from '../security/symlinks.js';
import { logSecurityEvent } from '../security/events.js';
import { projectPins, setProjectPin } from '../profiles/profiles.js';
import { hashSkillDir } from '../registry/metadata.js';

const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

// Skill ids become directory names, so an empty or traversal-shaped id is refused.
function skillId(...candidates) {
  for (const c of candidates) {
    if (c === undefined || c === null || c === '') continue;
    const id = slug(c);
    if (id) return id;
  }
  throw new Error(`Cannot derive a skill id from ${JSON.stringify(candidates.filter(Boolean))}; pass --as <name>.`);
}

// How much a collection is trusted; relock never lets a hand-moved skill gain trust.
const TRUST_RANK = { quarantine: 0, experimental: 1, 'third-party': 2, community: 2, official: 3 };

function discard(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // A leftover under .infaix/staging is harmless; failing a finished operation is not.
  }
}

// Per-file hashes, so a later relock can name what changed. Same files as hashSkillDir.
function fileHashes(dir, prefix = '', out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) fileHashes(full, rel, out);
    else out[rel] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  }
  return out;
}

function stamp(entry, dir) {
  entry.contentHash = hashSkillDir(dir);
  entry.files = fileHashes(dir);
  return entry;
}

function assertPartialAllowed({ omitted = [], truncated = false }, allowPartial) {
  if (allowPartial || (!omitted.length && !truncated)) return;
  const parts = omitted.slice(0, 5).map((o) => `${o.path} (${o.reason})`);
  if (omitted.length > 5) parts.push(`… ${omitted.length - 5} more`);
  if (truncated) parts.push('GitHub truncated the tree listing');
  throw new Error(`Not every file of this skill could be fetched: ${parts.join('; ')}. Clone the repository and install the local directory, or pass --allow-partial.`);
}

// Accepts "github:owner/repo/path/to/skill@ref", "owner/repo/skill-name"
// (resolved through the external catalogue) or a local directory.
export function parseSpec(spec, catalog = []) {
  if (fs.existsSync(spec) && fs.statSync(spec).isDirectory()) return { type: 'local', path: path.resolve(spec) };
  const gh = spec.match(/^github:([\w.-]+\/[\w.-]+)\/(.+?)(?:@([\w./-]+))?$/);
  if (gh) {
    if (gh[3] && (gh[3].includes('..') || gh[3].startsWith('/') || gh[3].includes('\\'))) throw new Error(`Invalid git ref "${gh[3]}"`);
    return { type: 'github', repo: gh[1], path: gh[2], ref: gh[3] };
  }
  const entry = catalog.find((c) => c.id === spec);
  if (entry?.source?.type === 'github') return { type: 'github', repo: entry.source.repo, path: entry.source.path, ref: entry.source.ref, catalogEntry: entry };
  throw new Error(`Cannot resolve skill spec "${spec}". Use github:owner/repo/path[@ref], a catalogue id, or a local directory.`);
}

export class SkillManager {
  constructor({ registry, github }) {
    this.registry = registry;
    this.root = registry.root;
    this.github = github;
    this.state = statePaths(this.root);
  }

  // A missing lockfile is empty; an unreadable one must not be overwritten with an empty one.
  lock() {
    if (!fs.existsSync(this.state.lock)) return { version: 1, skills: {} };
    const lock = readJson(this.state.lock, null);
    if (!lock?.skills) throw new Error(`${this.state.lock} is corrupt; restore it from ${path.join(this.state.backups, '_lockfile')} or version control before changing skills.`);
    return lock;
  }

  saveLock(lock) {
    writeJson(this.state.lock, lock);
  }

  // Builds the new copy aside and swaps it in with renames, so a failed or locked
  // write leaves the installed copy as it was. No `dest` means remove.
  replaceDir(oldDir, dest, build) {
    const staging = path.join(this.state.base, 'staging', crypto.randomBytes(8).toString('hex'));
    const aside = `${staging}.old`;
    fs.mkdirSync(path.dirname(staging), { recursive: true });
    try {
      if (dest) build(staging);
      if (oldDir) rename(oldDir, aside);
      try {
        if (dest) this.renameInto(staging, dest);
      } catch (err) {
        if (oldDir) rename(aside, oldDir);
        throw err;
      }
    } finally {
      discard(staging);
    }
    discard(aside);
  }

  renameInto(from, dest) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(dest)) {
      if (fs.readdirSync(dest).length) throw new Error(`${dest} already exists; remove or rename it first.`);
      fs.rmdirSync(dest);
    }
    rename(from, dest);
  }

  collectionDir(collection) {
    if (!Object.hasOwn(COLLECTIONS, collection)) throw new Error(`Unknown collection "${collection}"`);
    return path.join(this.root, 'skills', collection);
  }

  locate(id) {
    // An id is one directory name; anything else could reach outside the collections.
    if (typeof id !== 'string' || !id || id === '.' || id === '..' || /[\\/]/.test(id)) return null;
    for (const collection of Object.keys(COLLECTIONS)) {
      const dir = path.join(this.collectionDir(collection), id);
      if (fs.existsSync(path.join(dir, 'SKILL.md'))) return { collection, dir };
    }
    return null;
  }

  writeFiles(dir, files) {
    for (const [rel, content] of Object.entries(files)) {
      const target = path.resolve(dir, rel);
      if (!target.startsWith(path.resolve(dir) + path.sep)) throw new Error(`Refusing path outside skill directory: ${rel}`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
  }

  backup(id) {
    const loc = this.locate(id);
    if (!loc) return null;
    const dest = path.join(this.state.backups, id, new Date().toISOString().replace(/[:.]/g, '-'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(loc.dir, dest, { recursive: true });
    return { dest, collection: loc.collection, version: readJson(path.join(loc.dir, 'skill.json'), {}).version };
  }

  async fetch(spec) {
    if (spec.type === 'local') {
      assertNoSymlinks(spec.path);
      const files = {};
      const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.name === '.git' || e.name === 'node_modules') continue;
          const full = path.join(d, e.name);
          if (e.isSymbolicLink() || fs.lstatSync(full).isSymbolicLink()) {
            throw new Error(`Skill directory contains symlink(s): ${path.relative(spec.path, full).split(path.sep).join('/')}`);
          }
          if (e.isDirectory()) walk(full);
          else {
            // Binary files stay Buffers so images and fonts are copied byte for byte.
            const rel = path.relative(spec.path, full).split(path.sep).join('/');
            files[rel] = isTextFile(rel) ? fs.readFileSync(full, 'utf8') : fs.readFileSync(full);
          }
        }
      };
      walk(spec.path);
      return { files, omitted: [], truncated: false, source: { type: 'local', path: spec.path } };
    }
    const { files, ref, treeSha, commit, omitted = [], truncated = false } = await this.github.fetchSkillFiles(spec.repo, spec.ref, spec.path);
    const repoMeta = await this.github.repoMeta(spec.repo).catch(() => ({}));
    const resolvedCommit = commit || (await this.github.resolveCommit?.(spec.repo, ref).catch(() => null));
    if (!resolvedCommit) throw new Error(`Could not resolve commit for ${spec.repo}@${ref || 'HEAD'}`);
    return {
      files,
      omitted,
      truncated,
      source: {
        type: 'github',
        repo: spec.repo,
        path: spec.path,
        ref,
        treeSha,
        commit: resolvedCommit,
        url: `https://github.com/${spec.repo}/tree/${ref}/${spec.path}`,
        repoLicense: repoMeta.license?.spdx_id || null,
      },
    };
  }

  /**
   * Installs into quarantine by default. Nothing in the fetched files is run;
   * a blocked security verdict is still stored in quarantine for inspection
   * but can never be approved without remediation.
   */
  async install(specString, { collection = 'quarantine', as, catalog = [], force = false, allowPartial = false } = {}) {
    const spec = parseSpec(specString, catalog);
    let fetched;
    try {
      fetched = await this.fetch(spec);
    } catch (err) {
      if (/symlink/i.test(err.message)) logSecurityEvent(this.root, { type: 'symlink-refused', spec: specString, reason: err.message });
      throw err;
    }
    const { files, source } = fetched;
    if (typeof files['SKILL.md'] !== 'string') throw new Error('No SKILL.md found at the given location; this is not an agent skill (see `infaix-skills classify`).');
    assertPartialAllowed(fetched, allowPartial);

    const { data: fm } = parseFrontmatter(files['SKILL.md']);
    const id = skillId(as, fm.name, path.basename(spec.path));
    const existing = this.locate(id);
    if (existing && !force) throw new Error(`Skill "${id}" is already installed (use --as to rename or update to replace).`);
    if (existing?.collection === 'official') throw new Error(`Skill "${id}" is an official skill; install the new copy under another name with --as.`);

    const scan = scanFiles(files);
    if (scan.verdict === 'block') logSecurityEvent(this.root, { type: 'scan-block', spec: specString, findings: scan.findings.filter((f) => f.severity === 'critical').map((f) => f.rule) });
    let upstreamMeta = {};
    try {
      upstreamMeta = files['skill.json'] ? JSON.parse(files['skill.json']) : {};
    } catch {
      upstreamMeta = {};
    }
    // Only the generator and approve may set these; upstream could otherwise skip review.
    delete upstreamMeta.generated;
    delete upstreamMeta.licenceAcceptance;
    const licenceId = fm.license || upstreamMeta.license || source.repoLicense || null;
    const licence = checkLicence(licenceId);
    const target = scan.verdict === 'block' ? 'quarantine' : collection;
    if (target !== 'quarantine' && (scan.verdict !== 'pass' || !licence.compatible)) {
      throw new Error(`Direct install into "${collection}" requires a passing scan and compatible licence (scan: ${scan.verdict}, licence: ${licence.status}). Install to quarantine and approve after review.`);
    }

    const prior = this.lock().skills[id];
    if (prior?.revoked && target !== 'quarantine') throw new Error(`Skill "${id}" is revoked; it can only be reinstalled into quarantine.`);

    const sidecar = {
      ...upstreamMeta,
      id,
      version: fm.metadata?.version || fm.version || (source.treeSha ? `${source.ref}+${source.treeSha.slice(0, 7)}` : '0.0.0'),
      license: licenceId,
      source: { ...source, fetchedAt: new Date().toISOString(), originalName: fm.name || null },
    };
    const dir = path.join(this.collectionDir(target), id);
    // A forced reinstall keeps the replaced copy as a backup in the lock history.
    const replaced = existing ? this.backup(id) : null;
    this.replaceDir(existing?.dir, dir, (staging) => this.writeFiles(staging, { ...files, 'skill.json': `${JSON.stringify(sidecar, null, 2)}\n` }));

    const lock = this.lock();
    const history = [...(lock.skills[id]?.history || [])];
    if (replaced) history.push({ version: replaced.version, collection: replaced.collection, backup: replaced.dest, at: new Date().toISOString(), action: 'force-install' });
    lock.skills[id] = { collection: target, version: sidecar.version, source: sidecar.source, commit: sidecar.source.commit || null, pinned: false, installedAt: sidecar.source.fetchedAt, scan: scan.verdict, licence: licence.status, history };
    if (prior?.revoked) Object.assign(lock.skills[id], { revoked: true, revokeReason: prior.revokeReason, revokedAt: prior.revokedAt });
    stamp(lock.skills[id], dir);
    this.saveLock(lock);
    this.registry.rebuild();
    return { id, collection: target, scan, licence, scripts: scan.scripts, note: target === 'quarantine' ? 'Quarantined: run `infaix-skills approve` after review.' : undefined };
  }

  approve(id, { to, by = process.env.USERNAME || process.env.USER || 'unknown', acceptLicence = false } = {}) {
    const loc = this.locate(id);
    if (!loc) throw new Error(`Skill "${id}" not installed`);
    if (!['quarantine', 'experimental'].includes(loc.collection)) throw new Error(`Skill "${id}" is already in "${loc.collection}"`);
    if (this.lock().skills[id]?.revoked) throw new Error(`Skill "${id}" is revoked; remove "revoked" from its entry in ${this.state.lock} before approval.`);
    const scan = scanSkillDir(loc.dir);
    if (scan.verdict === 'block') {
      logSecurityEvent(this.root, { type: 'approve-blocked', id, findings: scan.findings.filter((f) => f.severity === 'critical').map((f) => f.rule) });
      throw new Error(`Security scan blocks approval: ${scan.findings.filter((f) => f.severity === 'critical').map((f) => `${f.rule} (${f.file}:${f.line})`).join('; ')}`);
    }
    const meta = readJson(path.join(loc.dir, 'skill.json'), {});
    const licence = meta.generated ? { compatible: true, status: 'allowed' } : checkLicence(meta.license);
    if (!licence.compatible && !acceptLicence) throw new Error(`Licence "${meta.license}" needs explicit acceptance (--accept-licence) after manual review.`);
    const dest = to || (meta.generated ? 'official' : meta.source?.forkedFrom ? 'community' : 'third-party');
    if (!licence.compatible) {
      // Record who accepted an unverified licence so validation can tell it from an oversight.
      writeJson(path.join(loc.dir, 'skill.json'), { ...meta, licenceAcceptance: { by, at: new Date().toISOString(), licence: meta.license || null } });
    }
    // The reviewed copy, including any licence acceptance, is what the lock will describe.
    // Hashed before the move, so unreadable files stop the approval while it is still quarantined.
    const hashes = stamp({}, loc.dir);
    this.move(id, dest);
    const lock = this.lock();
    Object.assign(lock.skills[id], hashes);
    lock.skills[id].scan = scan.verdict;
    this.saveLock(lock);
    fs.mkdirSync(path.dirname(this.state.approvals), { recursive: true });
    fs.appendFileSync(this.state.approvals, `${JSON.stringify({ at: new Date().toISOString(), id, from: loc.collection, to: dest, by, scan: scan.verdict, findings: scan.findings.length })}\n`);
    logSecurityEvent(this.root, { type: 'approve', id, from: loc.collection, to: dest, by, scan: scan.verdict });
    return { id, from: loc.collection, to: dest, scan: scan.verdict, findings: scan.findings };
  }

  move(id, collection) {
    const loc = this.locate(id);
    const dest = path.join(this.collectionDir(collection), id);
    const lock = this.lock(); // read first: a corrupt lockfile must fail before files move
    if (loc.dir !== dest) this.renameInto(loc.dir, dest);
    if (lock.skills[id]) lock.skills[id].collection = collection;
    else lock.skills[id] = { collection, version: readJson(path.join(dest, 'skill.json'), {}).version, history: [] };
    this.saveLock(lock);
    this.registry.rebuild();
  }

  quarantine(id, reason) {
    this.move(id, 'quarantine');
    const lock = this.lock();
    lock.skills[id].quarantineReason = reason;
    this.saveLock(lock);
  }

  revoke(id, reason = 'revoked') {
    const loc = this.locate(id);
    if (!loc) throw new Error(`Skill "${id}" not installed`);
    if (loc.collection === 'official') throw new Error('Official skills cannot be revoked by collection move; disable them instead.');
    if (loc.collection !== 'quarantine') this.move(id, 'quarantine');
    const lock = this.lock();
    lock.skills[id] = { ...(lock.skills[id] || { history: [] }), collection: 'quarantine', revoked: true, revokeReason: reason, revokedAt: new Date().toISOString() };
    this.saveLock(lock);
    logSecurityEvent(this.root, { type: 'revoke', id, reason });
    return { id, revoked: true, reason };
  }

  reject(id, reason = 'rejected after review') {
    return this.revoke(id, reason);
  }

  revokedIds() {
    const lock = this.lock();
    return Object.entries(lock.skills || {}).filter(([, entry]) => entry.revoked).map(([id]) => id);
  }

  removeDir(id) {
    const loc = this.locate(id);
    if (loc) this.replaceDir(loc.dir, null);
  }

  uninstall(id) {
    const loc = this.locate(id);
    if (!loc) throw new Error(`Skill "${id}" not installed`);
    if (loc.collection === 'official') throw new Error('Official skills cannot be uninstalled; disable them per project instead.');
    const lock = this.lock(); // before removal, so a corrupt lockfile leaves the skill in place
    const backup = this.backup(id);
    this.removeDir(id);
    const entry = lock.skills[id] || { history: [] };
    entry.history = [...(entry.history || []), { version: backup.version, collection: backup.collection, backup: backup.dest, at: new Date().toISOString(), action: 'uninstall' }];
    entry.removed = true;
    lock.skills[id] = entry;
    this.saveLock(lock);
    this.registry.rebuild();
    return { id, backup: backup.dest };
  }

  pin(id, pinned = true, { projectDir, version } = {}) {
    const lock = this.lock();
    if (!lock.skills[id] && !this.locate(id)) throw new Error(`Skill "${id}" has no lock entry`);
    if (projectDir) {
      const current = version || lock.skills[id]?.version || readJson(path.join(this.locate(id).dir, 'skill.json'), {}).version;
      return setProjectPin(projectDir, id, pinned ? current : null);
    }
    if (!lock.skills[id]) throw new Error(`Skill "${id}" has no lock entry`);
    lock.skills[id].pinned = pinned;
    this.saveLock(lock);
    return lock.skills[id];
  }

  projectPin(id, projectDir) {
    return projectPins(projectDir)[id] || null;
  }

  async update(id, { ref, force = false, allowPartial = false } = {}) {
    const lock = this.lock();
    const entry = lock.skills[id];
    const loc = this.locate(id);
    if (!entry || !loc) throw new Error(`Skill "${id}" is not a managed install`);
    if (entry.pinned && !force) throw new Error(`Skill "${id}" is pinned at ${entry.version}; unpin or use --force.`);
    if (entry.source?.type !== 'github') throw new Error('Only GitHub-sourced skills can be updated remotely');
    const currentHash = hashSkillDir(loc.dir);
    if (entry.contentHash && currentHash !== entry.contentHash && !force) {
      throw new Error(`Skill "${id}" content hash mismatch: installed files changed since the lock was written. Review with \`infaix-skills relock ${id}\`.`);
    }
    const requested = ref || entry.source?.ref;
    const fetched = await this.fetch({ type: 'github', repo: entry.source.repo, path: entry.source.path, ref: requested });
    const { files, source } = fetched;
    if (requested && /^[0-9a-f]{7,40}$/i.test(requested) && source.commit && !source.commit.startsWith(requested) && source.commit !== requested) {
      throw new Error(`Pinned commit ${requested} for "${id}" resolved to ${source.commit}; refusing a moved ref.`);
    }
    if (source.commit && entry.commit && source.commit === entry.commit) {
      return { id, updated: false, version: entry.version, commit: entry.commit, contentHash: currentHash };
    }
    if (source.treeSha && source.treeSha === entry.source.treeSha) return { id, updated: false, version: entry.version };

    // Everything that can fail is checked before the installed copy is touched.
    if (typeof files['SKILL.md'] !== 'string') throw new Error(`Update of "${id}" found no SKILL.md upstream; the installed copy is unchanged.`);
    assertPartialAllowed(fetched, allowPartial);
    const scan = scanFiles(files);
    // A changed skill that no longer scans clean loses its trust status.
    const target = scan.verdict === 'pass' ? loc.collection : 'quarantine';
    const { data: fm } = parseFrontmatter(files['SKILL.md']);
    const shortTree = source.treeSha ? source.treeSha.slice(0, 7) : (source.commit || '').slice(0, 7) || 'unknown';
    const version = fm.metadata?.version || fm.version || `${source.ref || 'HEAD'}+${shortTree}`;
    const prev = readJson(path.join(loc.dir, 'skill.json'), {});
    const sidecar = { ...prev, version, source: { ...source, fetchedAt: new Date().toISOString(), originalName: fm.name || null } };

    const backup = this.backup(id);
    const dir = path.join(this.collectionDir(target), id);
    try {
      this.replaceDir(loc.dir, dir, (staging) => this.writeFiles(staging, { ...files, 'skill.json': `${JSON.stringify(sidecar, null, 2)}\n` }));
    } catch (err) {
      throw new Error(`Update of "${id}" failed and the previous version was restored: ${err.message}`);
    }

    const next = this.lock();
    next.skills[id] = { ...entry, collection: target, version, source: sidecar.source, commit: sidecar.source.commit || null, scan: scan.verdict, history: [...(entry.history || []), { version: backup.version, collection: backup.collection, backup: backup.dest, at: new Date().toISOString(), action: 'update' }] };
    stamp(next.skills[id], dir);
    this.saveLock(next);
    this.registry.rebuild();
    return { id, updated: true, from: entry.version, to: version, collection: target, scan: scan.verdict };
  }

  rollback(id, { version } = {}) {
    const lock = this.lock();
    const entry = lock.skills[id];
    const history = entry?.history || [];
    const point = version ? [...history].reverse().find((h) => h.version === version) : history[history.length - 1];
    if (!point || !fs.existsSync(point.backup)) throw new Error(`No backup available for "${id}"${version ? ` at ${version}` : ''}`);
    const installed = this.locate(id);
    const current = installed ? this.backup(id) : null;
    // Rolling back must not undo a revocation by restoring the copy into a trusted collection.
    const collection = entry.revoked ? 'quarantine' : point.collection;
    const dest = path.join(this.collectionDir(collection), id);
    this.replaceDir(installed?.dir, dest, (staging) => fs.cpSync(point.backup, staging, { recursive: true }));
    entry.history = history.filter((h) => h !== point);
    if (current) entry.history.push({ version: current.version, collection: current.collection, backup: current.dest, at: new Date().toISOString(), action: 'rollback' });
    entry.collection = collection;
    entry.version = point.version;
    // The lock must describe the restored files, or the next update refuses or no-ops.
    const restored = readJson(path.join(dest, 'skill.json'), {});
    stamp(entry, dest);
    if (restored.source) {
      entry.source = restored.source;
      entry.commit = restored.source.commit || null;
    }
    delete entry.removed;
    lock.skills[id] = entry;
    this.saveLock(lock);
    this.registry.rebuild();
    return { id, restored: point.version, collection };
  }

  /** Lock entries whose files or collection no longer match the disk. */
  drift() {
    const out = [];
    for (const [id, entry] of Object.entries(this.lock().skills)) {
      if (entry.removed) continue;
      const loc = this.locate(id);
      if (!loc) {
        out.push({ id, missing: true });
        continue;
      }
      const moved = loc.collection !== entry.collection ? { from: entry.collection, to: loc.collection } : null;
      let changed = false;
      try {
        changed = Boolean(entry.contentHash) && hashSkillDir(loc.dir) !== entry.contentHash;
      } catch {
        changed = true; // symlinks cannot be hashed; the security scan reports them
      }
      if (moved || changed) out.push({ id, moved, changed });
    }
    return out;
  }

  // Null when unknown: older entries hold only a whole-directory hash, unless a backup still matches it.
  changedFiles(id, entry, dir) {
    let before = entry.files;
    const backups = path.join(this.state.backups, id);
    if (!before && entry.contentHash && fs.existsSync(backups)) {
      const match = fs.readdirSync(backups).map((name) => path.join(backups, name)).find((b) => hashSkillDir(b) === entry.contentHash);
      if (match) before = fileHashes(match);
    }
    if (!before) return null;
    const after = fileHashes(dir);
    return {
      added: Object.keys(after).filter((f) => !Object.hasOwn(before, f)).sort(),
      removed: Object.keys(before).filter((f) => !Object.hasOwn(after, f)).sort(),
      modified: Object.keys(after).filter((f) => Object.hasOwn(before, f) && before[f] !== after[f]).sort(),
    };
  }

  reviewRelock(id, { acceptLicence = false } = {}) {
    const entry = this.lock().skills[id];
    if (!entry || entry.removed) throw new Error(`Skill "${id}" is not a managed install`);
    const loc = this.locate(id);
    if (!loc) throw new Error(`Skill "${id}" is missing from disk; restore its files or use rollback.`);
    const scan = scanSkillDir(loc.dir);
    const linked = scan.findings.some((f) => f.rule === 'symlink');
    const meta = readJson(path.join(loc.dir, 'skill.json'), {});
    const moved = loc.collection !== entry.collection ? { from: entry.collection, to: loc.collection } : null;
    const changed = !linked && Boolean(entry.contentHash) && hashSkillDir(loc.dir) !== entry.contentHash;
    const blockers = [];
    if (scan.verdict === 'block') blockers.push(`security scan blocks: ${scan.findings.filter((f) => f.severity === 'critical').map((f) => `${f.rule} (${f.file}:${f.line})`).join('; ')}`);
    if (moved && TRUST_RANK[moved.to] > TRUST_RANK[moved.from]) blockers.push(`moved from ${moved.from} to ${moved.to} outside the manager; move it back and run approve`);
    if (entry.revoked && loc.collection !== 'quarantine') blockers.push('revoked skills stay in quarantine');
    if (!['quarantine', 'official'].includes(loc.collection) && !meta.generated && !meta.licenceAcceptance && !acceptLicence && !checkLicence(meta.license).compatible) {
      blockers.push(`licence "${meta.license}" needs explicit acceptance (--accept-licence)`);
    }
    return {
      id,
      collection: loc.collection,
      moved,
      changed,
      // A first hash for an entry that never had one is still worth recording.
      stale: Boolean(moved || changed || !entry.contentHash),
      files: linked ? null : this.changedFiles(id, entry, loc.dir),
      scan: scan.verdict,
      findings: scan.findings.filter((f) => f.severity !== 'low'),
      blockers,
    };
  }

  /**
   * Accepts intentional local edits (or an outside move to a less trusted
   * collection) into the lockfile. Writes nothing without `yes`, and never
   * changes a skill file or a skill's trust.
   */
  relock(id, { all = false, yes = false, acceptLicence = false, by = process.env.USERNAME || process.env.USER || 'unknown' } = {}) {
    if (!all && !id) throw new Error('relock needs a skill id, or --all');
    const ids = all ? this.drift().filter((d) => !d.missing).map((d) => d.id) : [id];
    const skills = ids.map((each) => this.reviewRelock(each, { acceptLicence }));
    const ready = skills.filter((s) => s.stale && !s.blockers.length);
    if (yes) {
      for (const s of skills.filter((x) => x.blockers.length)) logSecurityEvent(this.root, { type: 'relock-blocked', id: s.id, reasons: s.blockers });
      if (!all && skills[0].blockers.length) throw new Error(`Cannot relock "${id}": ${skills[0].blockers.join('; ')}`);
    }
    if (!yes || !ready.length) return { applied: false, skills };

    const lock = this.lock();
    const backup = path.join(this.state.backups, '_lockfile', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    fs.copyFileSync(this.state.lock, backup);
    for (const s of ready) {
      const entry = lock.skills[s.id];
      entry.collection = s.collection;
      entry.scan = s.scan;
      stamp(entry, this.locate(s.id).dir);
    }
    this.saveLock(lock);
    fs.mkdirSync(path.dirname(this.state.approvals), { recursive: true });
    for (const s of ready) {
      const event = { id: s.id, from: s.moved?.from || s.collection, to: s.collection, by, scan: s.scan };
      fs.appendFileSync(this.state.approvals, `${JSON.stringify({ at: new Date().toISOString(), action: 'relock', ...event, findings: s.findings.length, licenceAccepted: acceptLicence || undefined })}\n`);
      logSecurityEvent(this.root, { type: 'relock', ...event });
    }
    return { applied: true, relocked: ready.map((s) => s.id), lockBackup: backup, skills };
  }

  fork(id, newId) {
    const loc = this.locate(id);
    if (!loc) throw new Error(`Skill "${id}" not installed`);
    if (this.lock().skills[id]?.revoked) throw new Error(`Skill "${id}" is revoked and cannot be forked.`);
    const forkId = skillId(newId, `${id}-infaix`);
    if (this.locate(forkId)) throw new Error(`Skill "${forkId}" already exists`);
    const dest = path.join(this.collectionDir('experimental'), forkId);
    fs.cpSync(loc.dir, dest, { recursive: true });
    const meta = readJson(path.join(dest, 'skill.json'), {});
    const forked = { ...meta, id: forkId, version: '0.1.0', source: { ...meta.source, forkedFrom: { id, version: meta.version, collection: loc.collection, upstream: meta.source } } };
    writeJson(path.join(dest, 'skill.json'), forked);
    const skillMd = fs.readFileSync(path.join(dest, 'SKILL.md'), 'utf8').replace(/^(---[\s\S]*?\nname:\s*).*$/m, `$1${forkId}`);
    fs.writeFileSync(path.join(dest, 'SKILL.md'), skillMd);
    this.registry.rebuild();
    return { id: forkId, collection: 'experimental', forkedFrom: id, note: 'Edit, then approve to move it into the community collection.' };
  }

  export(id, destDir) {
    const loc = this.locate(id);
    if (!loc) throw new Error(`Skill "${id}" not installed`);
    const dest = path.resolve(destDir, id);
    fs.cpSync(loc.dir, dest, { recursive: true });
    const meta = readJson(path.join(loc.dir, 'skill.json'), {});
    const src = meta.source || {};
    const notices = ['THIRD_PARTY_NOTICES', 'THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.txt'].find((name) => fs.existsSync(path.join(dest, name)));
    const lines = [`# Attribution: ${id}`, '', `Version: ${meta.version || 'unknown'}`, `Licence: ${meta.license || 'unspecified'}`, `Collection: ${loc.collection}`];
    if (src.repo) lines.push(`Upstream: ${src.url || src.repo} (ref ${src.ref}, tree ${src.treeSha || 'n/a'})`);
    if (src.forkedFrom) lines.push(`Forked from: ${src.forkedFrom.id} @ ${src.forkedFrom.version}`);
    if (notices) lines.push(`Third-party notices: ${notices}`);
    fs.writeFileSync(path.join(dest, 'ATTRIBUTION.md'), `${lines.join('\n')}\n`);
    return { id, dest, notices: notices || null };
  }
}
