// Canonical skill selection. Repositories often mirror the same SKILL.md into
// several agent folders, translate it, or keep fixtures beside the real skill.
// Only one canonical copy is catalogued.

const EXCLUDE = [
  /(^|\/)(test|tests|fixtures|__fixtures__|node_modules)\//i,
  /(^|\/)docs\/(ja-JP|zh-CN|zh-TW|ko-KR|es|tr|pt-BR|ar|ru|de|fr)\//i,
  /(^|\/)(cli\/assets|\.vc\/automations|\.automations)\//i,
  /(^|\/)tests\/oracle\//i,
];

const PREFERRED = [
  /^skills\//,
  /^\.agents\/skills\//,
  /^\.github\/skills\//,
  /^\.github\/plugins\/[^/]+\/skills\//,
  /^plugins\/[^/]+\/skills\//,
  /^agent-skills\//,
  /^mcp-skills\//,
  /^skills\//,
];

export function isExcludedPath(file) {
  return EXCLUDE.some((re) => re.test(file));
}

function rank(file) {
  const idx = PREFERRED.findIndex((re) => re.test(file));
  return idx < 0 ? PREFERRED.length : idx;
}

export function skillFolder(file) {
  const parts = file.split('/');
  if (parts.length === 1) return '.';
  return parts[parts.length - 2];
}

// Mirrors share their path below the last "skills/" folder. Keying on the parent
// folder alone merged distinct skills such as react/testing and vue/testing.
function mirrorKey(file) {
  const below = file.match(/^(?:.*\/)?skills\/(.+)\/SKILL\.md$/);
  return below ? below[1] : skillFolder(file);
}

// files: repository-relative SKILL.md paths. Returns canonical paths and the
// rejected mirrors, each with the path that was kept.
export function selectCanonical(files) {
  const kept = [];
  const rejected = [];
  const byName = new Map();
  const skillFiles = files.filter((f) => /(^|\/)SKILL\.md$/.test(f));
  const hasCanonicalTree = skillFiles.some((f) => f.startsWith('skills/'));
  for (const file of skillFiles) {
    if (isExcludedPath(file)) {
      rejected.push({ path: file, reason: 'fixture, translation, generated asset or test oracle' });
      continue;
    }
    if (hasCanonicalTree && /^\.(claude|cursor|codex|gemini|kiro|openclaw|github)\//.test(file)) {
      rejected.push({ path: file, reason: 'agent-folder copy beside the canonical skills/ tree' });
      continue;
    }
    const name = mirrorKey(file);
    const prev = byName.get(name);
    if (!prev) {
      byName.set(name, file);
      continue;
    }
    const winner = rank(file) < rank(prev) || (rank(file) === rank(prev) && file.length < prev.length) ? file : prev;
    const loser = winner === file ? prev : file;
    byName.set(name, winner);
    rejected.push({ path: loser, reason: `mirror of ${winner}` });
  }
  for (const file of byName.values()) kept.push(file);
  kept.sort();
  return { kept, rejected };
}

export const OFFENSIVE = /\b(exploit-development|advanced-binary-exploitation|malware-analysis|redteam-operations|red-team-operator)\b/i;

export function adviceBoundary(text) {
  return /\b(diagnos|patient|medical|legal advice|lawsuit|tax filing|investment advice|prescri)/i.test(text)
    ? 'general-information-not-professional-advice'
    : null;
}
