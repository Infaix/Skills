import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson, statePaths } from '../core/paths.js';

export function loadProfiles(root) {
  const shipped = readJson(path.join(root, 'registry', 'profiles.json'), { profiles: [] });
  const customFile = path.join(statePaths(root).base, 'profiles.json');
  const custom = readJson(customFile, { profiles: [] });
  const byId = new Map();
  for (const p of shipped.profiles || []) byId.set(p.id, { ...p, source: 'shipped' });
  for (const p of custom.profiles || []) byId.set(p.id, { ...p, source: 'custom' });
  return [...byId.values()];
}

export function getProfile(root, id) {
  if (!id) return null;
  const profile = loadProfiles(root).find((p) => p.id === id);
  if (!profile) throw new Error(`Unknown profile "${id}"`);
  return profile;
}

export function activeProfileId(root, projectDir) {
  const project = readJson(path.join(projectDir, '.infaix', 'profile.json'), null);
  if (project?.profile) return project.profile;
  return readJson(path.join(statePaths(root).base, 'profile.json'), null)?.profile || null;
}

export function setActiveProfile(root, projectDir, id, { project = false } = {}) {
  getProfile(root, id);
  const file = project ? path.join(projectDir, '.infaix', 'profile.json') : path.join(statePaths(root).base, 'profile.json');
  // Keep other keys: pins live in this file too.
  writeJson(file, { ...readJson(file, {}), profile: id, updatedAt: new Date().toISOString() });
  return { profile: id, file };
}

export function saveCustomProfile(root, profile) {
  if (!profile?.id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(profile.id)) throw new Error('Profile id must be lowercase kebab-case');
  const file = path.join(statePaths(root).base, 'profiles.json');
  const current = readJson(file, { profiles: [] });
  current.profiles = [...(current.profiles || []).filter((p) => p.id !== profile.id), { ...profile, custom: true }];
  writeJson(file, current);
  return profile;
}

// Profiles boost ranking. They never remove a skill the task requires.
export function profileBoost(skill, profile) {
  if (!profile) return 0;
  const hay = [skill.id, skill.name, skill.category, skill.description, ...(skill.tags || []), ...(skill.capabilities || []), ...(skill.platforms || [])]
    .join(' ')
    .toLowerCase();
  const hits = (profile.boost || []).filter((term) => hay.includes(String(term).toLowerCase())).length;
  if (!hits) return 0;
  return Math.min(profile.maxBoost ?? 0.06, 0.02 * hits);
}

export function pinnedSkills(root, projectDir) {
  const project = readJson(path.join(projectDir, '.infaix', 'profile.json'), {});
  const global = readJson(path.join(statePaths(root).base, 'profile.json'), {});
  return { ...(global.pins || {}), ...(project.pins || {}), ...projectPins(projectDir) };
}

export function projectPins(projectDir) {
  return readJson(path.join(projectDir, '.infaix', 'pins.json'), { skills: {} }).skills || {};
}

export function setProjectPin(projectDir, id, version) {
  const file = path.join(projectDir, '.infaix', 'pins.json');
  const current = readJson(file, { skills: {} });
  current.skills = current.skills || {};
  if (version) current.skills[id] = { version, pinnedAt: new Date().toISOString() };
  else delete current.skills[id];
  writeJson(file, current);
  return { id, version: version || null, project: projectDir, skills: current.skills };
}

export function readDisabled(root) {
  return readJson(path.join(statePaths(root).base, 'disabled.json'), { skills: [] }).skills || [];
}

export function setDisabled(root, id, disabled) {
  const file = path.join(statePaths(root).base, 'disabled.json');
  const current = new Set(readDisabled(root));
  if (disabled) current.add(id);
  else current.delete(id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJson(file, { skills: [...current].sort() });
  return { id, disabled: current.has(id), skills: [...current].sort() };
}
