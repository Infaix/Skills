import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontmatter, stringifyFrontmatter } from '../src/core/frontmatter.js';
import { extractCapabilities, isTrivialTask } from '../src/router/capabilities.js';
import { estimateTokens, TokenLedger } from '../src/core/tokens.js';

test('frontmatter: scalars, block scalars, lists and nested maps', () => {
  const { data, body } = parseFrontmatter(
    '---\nname: demo\ndescription: >\n  Use when folding\n  long text.\ntags: [a, "b c"]\nlist:\n  - x\n  - y\nmetadata:\n  version: "1.2"\n  author: me\n---\n# Body\n',
  );
  assert.equal(data.name, 'demo');
  assert.equal(data.description, 'Use when folding long text.');
  assert.deepEqual(data.tags, ['a', 'b c']);
  assert.deepEqual(data.list, ['x', 'y']);
  assert.deepEqual(data.metadata, { version: '1.2', author: 'me' });
  assert.equal(body.trim(), '# Body');
});

test('frontmatter: CRLF and missing frontmatter', () => {
  assert.equal(parseFrontmatter('---\r\nname: x\r\n---\r\nbody').data.name, 'x');
  const none = parseFrontmatter('# just markdown');
  assert.equal(none.hasFrontmatter, false);
});

test('frontmatter: round trip quotes special characters', () => {
  const text = `${stringifyFrontmatter({ name: 'a', description: 'Use when: colons appear' })}\n`;
  assert.equal(parseFrontmatter(text).data.description, 'Use when: colons appear');
});

test('capabilities: strong keywords activate alone, weak ones need support', () => {
  const ids = (t) => extractCapabilities(t).map((c) => c.id);
  assert.ok(ids('build a level in godot').includes('godot'));
  assert.ok(!ids('add a button').includes('frontend-development'));
  assert.ok(ids('add a button component to the page').includes('frontend-development'));
});

test('capabilities: longest match across capabilities wins', () => {
  const ids = extractCapabilities('check for sql injection').map((c) => c.id);
  assert.ok(ids.includes('security-review'));
  assert.ok(!ids.includes('database-development'));
});

test('capabilities: UI and UX both activate on a combined design task', () => {
  const ids = extractCapabilities('design the UI and UX for a settings page').map((c) => c.id);
  assert.ok(ids.includes('frontend-development'), ids.join(','));
  assert.ok(ids.includes('ux-analysis'), ids.join(','));
});

test('capabilities: GitHub skill search activates skill-routing', () => {
  const ids = extractCapabilities('find a GitHub skill for terratest module testing').map((c) => c.id);
  assert.ok(ids.includes('skill-routing'), ids.join(','));
});

test('distinctive skill query drops search noise and short words', async () => {
  const { distinctiveSkillQuery } = await import('../src/router/router.js');
  assert.equal(distinctiveSkillQuery('find a GitHub skill for terratest module testing'), 'terratest');
});

test('capabilities: REST work does not activate engine capabilities', () => {
  const ids = extractCapabilities('add a REST endpoint with integration tests').map((c) => c.id);
  assert.ok(ids.includes('api-design'));
  assert.ok(!ids.includes('roblox'));
  assert.ok(!ids.includes('godot'));
});

test('capabilities: plural variants count once', () => {
  const unit = extractCapabilities('tests test').find((c) => c.id === 'unit-testing');
  assert.equal(unit, undefined);
});

test('trivial task detection', () => {
  assert.ok(isTrivialTask('Fix a typo in the README'));
  assert.ok(isTrivialTask('what is this variable for?'));
  assert.ok(!isTrivialTask('Design the architecture for a payments service'));
});

test('token ledger sums by level', () => {
  const l = new TokenLedger();
  l.record('L0', 'a', 10);
  l.record('L2', 'b', 30);
  assert.equal(l.total(), 40);
  assert.deepEqual(l.summary().byLevel, { L0: 10, L2: 30 });
  assert.equal(estimateTokens('abcd'.repeat(10)), 10);
});
