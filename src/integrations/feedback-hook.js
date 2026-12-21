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
