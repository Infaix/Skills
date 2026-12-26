import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFrontmatter, stringifyFrontmatter } from '../src/core/frontmatter.js';
import { readJson, writeJson } from '../src/core/paths.js';
import { containsPhrase, normalize } from '../src/core/text.js';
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
