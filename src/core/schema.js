export const CATEGORIES = [
  'development',
  'ui',
  'ux',
  'game-development',
  'testing',
  'debugging',
  'loops',
  'swarms',
  'research',
  'devops',
  'ai-ml',
  'security',
  'documentation',
  'creative-production',
  'infrastructure',
  'project-management',
  'skill-ecosystem',
];

// Collection directory -> trust status. Trust is derived from where a skill
// lives, so promoting a skill always means moving it between collections.
export const COLLECTIONS = {
  official: 'trusted',
  'third-party': 'approved',
  community: 'approved-modified',
  experimental: 'experimental',
  quarantine: 'untrusted',
};

export const DEFAULT_ALLOWED_TRUST = ['trusted', 'approved', 'approved-modified'];

export const RESOURCE_KINDS = ['skill', 'plugin', 'tool', 'agent', 'workflow', 'prompt', 'instructions', 'framework'];

export const LICENCE_ALLOWLIST = ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'CC0-1.0', 'CC-BY-4.0', 'Unlicense', '0BSD', 'MPL-2.0'];

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function validateSkillMeta(meta) {
  const errors = [];
  const warnings = [];
  if (!meta || typeof meta !== 'object') return { valid: false, errors: ['metadata missing'], warnings };

  if (!meta.id || !ID_RE.test(meta.id)) errors.push(`id "${meta.id}" must be lowercase kebab-case`);
  if (!meta.name) errors.push('name is required');
  if (!meta.description) errors.push('description is required');
  else if (meta.description.length > 1024) errors.push('description exceeds 1024 characters');
  else if (meta.description.length < 40) warnings.push('description is very short; routing quality will suffer');
  if (meta.category && !CATEGORIES.includes(meta.category)) errors.push(`unknown category "${meta.category}"`);
  if (!meta.category) warnings.push('category missing');
  for (const field of ['tags', 'capabilities', 'platforms', 'dependencies', 'conflicts', 'aliases', 'keywords', 'useWhen', 'notWhen', 'projectCompatibility', 'environments']) {
    if (meta[field] !== undefined && !Array.isArray(meta[field])) errors.push(`${field} must be an array`);
  }
  if (!meta.capabilities?.length) warnings.push('no capabilities declared');
  if (!meta.version) warnings.push('version missing');
  // Official skills inherit the repository licence. Quarantine may still be undeclared, and so may a
  // generated skill or one whose missing licence a person accepted on approval.
  if ((!meta.license || meta.license === 'undeclared') && meta.collection && meta.collection !== 'official') {
    if (meta.collection === 'quarantine' || meta.generated || meta.licenceAccepted) warnings.push('license missing');
    else errors.push('license missing');
  }
  if (meta.collection && !(meta.collection in COLLECTIONS)) errors.push(`unknown collection "${meta.collection}"`);

  return { valid: errors.length === 0, errors, warnings };
}

// Level 0: the minimum needed to decide whether a skill is worth a closer look.
export function toLevel0(meta) {
  return {
    id: meta.id,
    name: meta.name,
    description: meta.description,
    category: meta.category,
    tags: meta.tags || [],
    capabilities: meta.capabilities || [],
    platforms: meta.platforms || [],
    version: meta.version || null,
    trust: meta.trust || null,
  };
}

// Level 1: enough to decide whether a shortlisted skill is necessary.
export function toLevel1(meta) {
  return {
    ...toLevel0(meta),
    summary: meta.summary || meta.description,
    dependencies: meta.dependencies || [],
    conflicts: meta.conflicts || [],
    trust: meta.trust,
    version: meta.version,
    contextTokens: meta.contextTokens,
    references: Object.fromEntries(
      Object.entries(meta.references || {}).map(([name, ref]) => [name, ref.when || '']),
    ),
  };
}
