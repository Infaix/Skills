import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from '../core/frontmatter.js';
import { readJson, statePaths } from '../core/paths.js';
import { projectPins } from '../profiles/profiles.js';
import { logSecurityEvent } from '../security/events.js';
import { scanSkillDir } from '../security/scanner.js';

/**
 * Skill loading, kept separate from routing. Routing decides; loading is an
 * explicit act by the agent or user for skills the router selected (or the
 * user named). Loading never executes anything inside a skill: bundled
 * scripts are returned as references only.
 */
export class SkillLoader {
  constructor({ registry, projectDir = process.cwd() }) {
    this.registry = registry;
    this.projectDir = projectDir;
  }

  pinnedBackup(id, version) {
    const lock = readJson(statePaths(this.registry.root).lock, { skills: {} });
    const history = lock.skills?.[id]?.history || [];
    const point = [...history].reverse().find((h) => h.version === version && h.backup && fs.existsSync(path.join(h.backup, 'SKILL.md')));
    return point?.backup || null;
  }

  load(id, { ref } = {}) {
    const meta = this.registry.get(id);
    if (!meta) throw this.registry.unknown(id);
    if (meta.collection === 'quarantine') {
      logSecurityEvent(this.registry.root, { type: 'load-refused', id, reason: 'quarantine' });
      throw new Error(`Skill "${id}" is quarantined; approve it before loading.`);
    }
    const revoked = readJson(statePaths(this.registry.root).lock, { skills: {} }).skills?.[id]?.revoked;
    if (revoked) {
      logSecurityEvent(this.registry.root, { type: 'load-refused', id, reason: 'revoked' });
      throw new Error(`Skill "${id}" is revoked; it cannot be loaded.`);
    }
    const scan = scanSkillDir(path.join(this.registry.root, meta.path));
    if (scan.verdict === 'block') {
      logSecurityEvent(this.registry.root, { type: 'load-refused', id, reason: 'scan-block' });
      throw new Error(`Skill "${id}" failed the security scan and cannot be loaded.`);
    }
    const pin = projectPins(this.projectDir)[id];
    if (pin?.version && pin.version !== meta.version) {
      const backup = this.pinnedBackup(id, pin.version);
      if (!backup) throw new Error(`Project pin for "${id}" needs version ${pin.version}, which is not available.`);
      // The backup is older content, so it gets its own scan.
      if (scanSkillDir(backup).verdict === 'block') {
        logSecurityEvent(this.registry.root, { type: 'load-refused', id, reason: 'scan-block', version: pin.version });
        throw new Error(`Pinned version ${pin.version} of "${id}" failed the security scan and cannot be loaded.`);
      }
      if (ref) throw new Error(`Reference loads for a project-pinned older version of "${id}" are not supported.`);
      const { body } = parseFrontmatter(fs.readFileSync(path.join(backup, 'SKILL.md'), 'utf8'));
      return { id, version: pin.version, content: body.trim(), executes: false, pinned: true };
    }
    if (ref) return { ...this.registry.loadReference(id, ref), executes: false };
    const loaded = this.registry.loadFull(id);
    return { ...loaded, executes: false };
  }

  loadPlan(routeResult) {
    const ids = [...new Set([...(routeResult.dependencies || []).filter((d) => !d.missing).map((d) => d.dependency), ...routeResult.selected.map((s) => s.id)])];
    return ids.map((id) => this.load(id));
  }
}
