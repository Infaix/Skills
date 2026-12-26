import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { importTraces, traceToFeedback } from '../execution/traces.js';

// Host adapters only translate an event into the existing feedback record.
// Routing, trust and discovery stay in the CLI and registry.
export const HOST_FEEDBACK = {
  cursor: { via: 'cli', command: 'feedback hook --host cursor <file>' },
  'claude-code': { via: 'cli', command: 'feedback hook --host claude-code <file>' },
  opencode: { via: 'plugin', tool: 'infaix_feedback', command: 'feedback hook --host opencode <file>' },
  infaixcode: { via: 'cli', command: 'feedback hook --host infaixcode <file>' },
};

export function recordHostEvent(feedback, event, { host } = {}) {
  const entry = traceToFeedback(event, { host });
  if (!entry) throw new Error('Host feedback event needs a task, prompt or user message');
  return feedback.record({ ...entry, notes: entry.notes || host || undefined });
}

export function importHostFeedback(feedback, raw, { host } = {}) {
  return importTraces(raw, { host }).map((entry) => feedback.record(entry));
}

const LOAD_COMMAND = /cli\.js["']?\s+load\s+["']?([a-z0-9][a-z0-9-]*)/g;

/**
 * Reads a Claude Code transcript and returns what it proves: the first user
 * prompt and the registry skills loaded without error. The outcome is not in a
 * transcript, so it is always recorded as unknown (never affects ranking).
 */
export function entryFromClaudeTranscript(raw, { isSkill }) {
  let task = '';
  const loads = [];
  const failed = new Set();
  for (const line of String(raw).split('\n')) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const content = row?.message?.content;
    const blocks = Array.isArray(content) ? content : [];
    if (row?.type === 'user' && !row.isMeta && !row.isSidechain && !task) {
      const text = typeof content === 'string' ? content : blocks.find((b) => b.type === 'text')?.text || '';
      if (text.trim() && !text.trim().startsWith('<')) task = text.trim();
    }
    for (const b of blocks) {
      if (b.type === 'tool_result' && b.is_error) failed.add(b.tool_use_id);
      if (b.type !== 'tool_use') continue;
      const input = b.input || {};
      if (b.name === 'Skill') loads.push([b.id, input.skill]);
      else if (/infaix_load$/.test(b.name)) loads.push([b.id, input.id]);
      else for (const m of String(input.command || '').matchAll(LOAD_COMMAND)) loads.push([b.id, m[1]]);
    }
  }
  const skills = [...new Set(loads.filter(([use, id]) => !failed.has(use) && id && isSkill(id)).map(([, id]) => id))];
  return task && skills.length ? { task, skills, succeeded: null } : null;
}

/** SessionEnd hook body: `input` is the JSON Claude Code writes to stdin. */
export function captureClaudeSession(eco, input) {
  const { session_id: session, transcript_path: file } = input || {};
  if (!file || !fs.existsSync(file)) return null;
  if (session && eco.feedback.entries().some((e) => e.session === session)) return null;
  const entry = entryFromClaudeTranscript(fs.readFileSync(file, 'utf8'), { isSkill: (id) => Boolean(eco.registry.get(id)) });
  return entry && eco.feedback.record({ ...entry, session, notes: 'claude-code' });
}

async function main() {
  // Opt-in hook entry point. A recording problem must never fail the session.
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (!input?.transcript_path || !fs.existsSync(input.transcript_path)) return;
    const { createEcosystem } = await import('../index.js');
    captureClaudeSession(createEcosystem(), input);
  } catch (err) {
    console.error(`infaix feedback hook: ${err.message}`);
  }
}

// Not awaited: index.js imports this module, so a top-level await would deadlock.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
