// The complexity assessment at S7_VERIFY is sealed by a subagent, not written from the main
// conversation: a file written there is shown on screen as it is written, which would hand
// the user the answer right above the question. These tests pin that wiring.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./helpers.cjs');

const AGENT = path.join(ROOT, '.claude', 'agents', 'katana-complexity-assessor.md');
const SESSION = path.join(ROOT, 'katana', 'workflows', 'session.md');

function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(m, 'agent file has no frontmatter');
  return m[1];
}

test('the complexity assessor agent exists with only Read and Write', () => {
  const fm = frontmatter(fs.readFileSync(AGENT, 'utf8'));
  assert.match(fm, /^name: katana-complexity-assessor$/m);
  assert.match(fm, /^tools: Read, Write$/m);
});

test('the assessor returns only the sealed path, never the assessment', () => {
  const text = fs.readFileSync(AGENT, 'utf8');
  assert.match(text, /SEALED <output path>/);
  assert.match(text, /Do not restate, summarise or hint at any part of the assessment/);
});

test('S7_VERIFY spawns the assessor instead of writing the sealed file itself', () => {
  const text = fs.readFileSync(SESSION, 'utf8');
  const start = text.indexOf('**The complexity tail');
  const end = text.indexOf('Append `test_run`', start);
  assert.ok(start > -1 && end > start, 'complexity tail not found in session.md');
  const tail = text.slice(start, end);
  assert.match(tail, /Spawn `katana-complexity-assessor`/);
  assert.doesNotMatch(tail, /Seal it to disk before saying anything, with the `Write` tool/);
  assert.match(tail, /Do not read that file yet/);
});
