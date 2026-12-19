import fs from 'node:fs';
import path from 'node:path';
import { readJson } from './paths.js';

const DEP_TRAITS = {
  react: 'react', next: 'nextjs', vue: 'vue', svelte: 'svelte', '@sveltejs/kit': 'svelte', express: 'express', fastify: 'fastify',
  tailwindcss: 'tailwind', '@playwright/test': 'playwright', cypress: 'cypress', jest: 'jest', vitest: 'vitest', prisma: 'prisma',
  '@opencode-ai/plugin': 'opencode', three: 'threejs', 'react-native': 'react-native', electron: 'electron', langchain: 'langchain',
};
const PY_TRAITS = ['django', 'flask', 'fastapi', 'torch', 'tensorflow', 'transformers', 'pytest', 'langchain', 'llama-index', 'vllm', 'bpy'];

// Cheap project fingerprint from root-level manifests only; no deep scans.
export function detectProject(dir = process.cwd()) {
  const traits = new Set();
  const exists = (p) => fs.existsSync(path.join(dir, p));
  let entries = [];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return { dir, traits: [] };
  }

  const pkg = readJson(path.join(dir, 'package.json'), null);
  if (pkg) {
    traits.add('javascript');
    const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
    for (const [dep, trait] of Object.entries(DEP_TRAITS)) if (deps[dep]) traits.add(trait);
    if (deps.typescript || exists('tsconfig.json')) traits.add('typescript');
  }
  const pyManifest = ['pyproject.toml', 'requirements.txt', 'setup.py'].find(exists);
  if (pyManifest) {
    traits.add('python');
    const text = fs.readFileSync(path.join(dir, pyManifest), 'utf8').toLowerCase();
    for (const t of PY_TRAITS) if (text.includes(t)) traits.add(t === 'torch' ? 'pytorch' : t);
  }
  if (exists('Cargo.toml')) traits.add('rust');
  if (exists('go.mod')) traits.add('go');
  if (entries.some((e) => e.endsWith('.csproj') || e.endsWith('.sln'))) traits.add('csharp');
  if (exists('project.godot')) traits.add('godot');
  if (exists('ProjectSettings') && exists('Assets')) traits.add('unity');
  if (entries.some((e) => e.endsWith('.uproject'))) traits.add('unreal');
  if (exists('default.project.json') || exists('aftman.toml') || exists('rokit.toml') || exists('wally.toml')) traits.add('roblox');
  if (entries.some((e) => e.endsWith('.blend'))) traits.add('blender');
  if (exists('Dockerfile') || exists('docker-compose.yml') || exists('compose.yaml')) traits.add('docker');
  if (exists('.github/workflows')) traits.add('github-actions');
  if (entries.some((e) => e.endsWith('.tf'))) traits.add('terraform');
  if (exists('.opencode') || exists('opencode.json')) traits.add('opencode');
  return { dir, traits: [...traits] };
}

export const ENGINE_TRAITS = ['godot', 'unity', 'unreal', 'roblox'];
