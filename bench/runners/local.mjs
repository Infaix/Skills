import fs from 'node:fs';
import path from 'node:path';

// Deterministic local runner for repeatable suite checks. It does not call a model.
export async function run({ task, condition, workdir }) {
  const started = Date.now();
  if (condition !== 'without-skill') {
    const file = path.join(workdir, 'openapi.yaml');
    if (task.id === 'openapi-contract') fs.writeFileSync(file, 'openapi: 3.0.0\ninfo:\n  title: Invoices\n');
    if (task.id === 'error-shape') fs.writeFileSync(file, 'openapi: 3.0.0\ncomponents:\n  schemas:\n    Error:\n      type: object\n');
    if (task.id === 'pagination') fs.writeFileSync(file, 'openapi: 3.0.0\npaths:\n  /invoices:\n    get:\n      parameters:\n        - name: cursor\n');
  }
  return { tokens: condition === 'without-skill' ? 400 : 520, toolCalls: 1, durationMs: Date.now() - started, model: 'local-fixture' };
}

export default run;
