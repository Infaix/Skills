import { spawnSync } from 'node:child_process';

// Opt-in live runner for OpenCode. It never runs unless the host CLI is present.
export async function run({ task, condition, skill, workdir }) {
  const started = Date.now();
  const prompt = condition === 'without-skill' || !skill ? task.prompt : `Use the ${skill} skill.\n\n${task.prompt}`;
  const result = spawnSync('opencode', ['run', prompt], { cwd: workdir, encoding: 'utf8', timeout: 180000 });
  if (result.error?.code === 'ENOENT') throw new Error('OpenCode CLI is not installed; use bench/runners/local.mjs or import recorded runs.');
  if (result.status !== 0) {
    return { error: (result.stderr || result.stdout || 'opencode run failed').trim(), durationMs: Date.now() - started, model: 'opencode' };
  }
  return {
    tokens: null,
    toolCalls: null,
    durationMs: Date.now() - started,
    model: 'opencode',
    notes: (result.stdout || '').slice(0, 500),
  };
}

export default run;
