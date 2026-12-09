const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { katana, tempDataRepo } = require('./helpers.cjs');

function writeNote(dataRepo, slug, { title, pattern, outcome, tldr }) {
  const notePath = path.join(dataRepo, 'knowledge', 'problems', `${slug}.md`);
  const content = `---
problem: ${slug}
title: ${title}
patterns: [${pattern}]
difficulty: medium
attempt: 1
outcome: ${outcome}
max_hint_depth: 0
verdict: PASS
date: 2026-12-09
solution: /abs/path/${slug}.java
url: https://leetcode.com/problems/${slug}/
---

## What is?

Stub what-is for ${slug}.

## Info

Stub mechanism prose for ${slug}.

## Key takeaways

- A transferable trigger for ${slug}
- Another trigger
- A third trigger

## TL;DR

${tldr}

## ELI5

Stub eli5 for ${slug}.
`;
  fs.writeFileSync(notePath, content, 'utf-8');
}

test('knowledge index on a fresh data repo with no problems writes a graceful placeholder', () => {
  const dataRepo = tempDataRepo();
  const r = katana(['knowledge', 'index'], { dataRepo });
  assert.equal(r.code, 0);
  const content = fs.readFileSync(path.join(dataRepo, 'knowledge', 'INDEX.md'), 'utf8');
  assert.match(content, /No problems recorded yet/);
});

test('knowledge index groups problems by their primary pattern with relative links and TL;DR text', () => {
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'knowledge', 'problems'), { recursive: true });
  fs.mkdirSync(path.join(dataRepo, 'knowledge', 'patterns'), { recursive: true });

  writeNote(dataRepo, 'two-sum', {
    title: 'Two Sum',
    pattern: 'arrays-hashing',
    outcome: 'solved_unaided',
    tldr: 'Hash the complement as you scan once.',
  });
  writeNote(dataRepo, 'valid-anagram', {
    title: 'Valid Anagram',
    pattern: 'arrays-hashing',
    outcome: 'solved_with_hints',
    tldr: 'Count letter frequencies and compare.',
  });
  fs.writeFileSync(path.join(dataRepo, 'knowledge', 'patterns', 'arrays-hashing.md'), '# stub\n');

  const r = katana(['knowledge', 'index'], { dataRepo });
  assert.equal(r.code, 0);

  const content = fs.readFileSync(path.join(dataRepo, 'knowledge', 'INDEX.md'), 'utf8');
  assert.match(content, /problems\/two-sum\.md/);
  assert.match(content, /problems\/valid-anagram\.md/);
  assert.match(content, /Hash the complement as you scan once\./);
  assert.match(content, /Count letter frequencies and compare\./);
  assert.match(content, /Chapter: \[arrays-hashing\]\(patterns\/arrays-hashing\.md\)/);
});

test('knowledge index reports a missing pattern chapter rather than crashing', () => {
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'knowledge', 'problems'), { recursive: true });

  writeNote(dataRepo, 'two-pointer-problem', {
    title: 'Two Pointer Problem',
    pattern: 'two-pointers',
    outcome: 'solved_unaided',
    tldr: 'Move two pointers inward.',
  });

  const r = katana(['knowledge', 'index'], { dataRepo });
  assert.equal(r.code, 0);

  const content = fs.readFileSync(path.join(dataRepo, 'knowledge', 'INDEX.md'), 'utf8');
  assert.match(content, /Chapter: not written yet/);
});

test('(gap 2) knowledge index derives outcome from the event log, overriding a wrong note frontmatter value', () => {
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'knowledge', 'problems'), { recursive: true });

  writeNote(dataRepo, 'two-sum', {
    title: 'Two Sum',
    pattern: 'arrays-hashing',
    outcome: 'solved_unaided', // deliberately wrong frontmatter value
    tldr: 'Hash the complement as you scan once.',
  });

  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'two-sum',
    '--patterns', 'arrays-hashing',
    '--json', '{"outcome":"solved_with_hints","max_hint_depth":2,"duration_sec":300}'], { dataRepo });

  const r = katana(['knowledge', 'index'], { dataRepo });
  assert.equal(r.code, 0);

  const content = fs.readFileSync(path.join(dataRepo, 'knowledge', 'INDEX.md'), 'utf8');
  const row = content.split('\n').find((l) => l.includes('two-sum.md'));
  assert.match(row, /solved_with_hints/);
  assert.doesNotMatch(row, /solved_unaided/);
});

test('(gap 2) a problem with no attempt_finished event in the log renders "not recorded", never a blank cell', () => {
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'knowledge', 'problems'), { recursive: true });

  writeNote(dataRepo, 'two-sum', {
    title: 'Two Sum',
    pattern: 'arrays-hashing',
    outcome: 'solved_unaided', // frontmatter value with no backing event
    tldr: 'Hash the complement as you scan once.',
  });

  const r = katana(['knowledge', 'index'], { dataRepo });
  assert.equal(r.code, 0);

  const content = fs.readFileSync(path.join(dataRepo, 'knowledge', 'INDEX.md'), 'utf8');
  const row = content.split('\n').find((l) => l.includes('two-sum.md'));
  assert.match(row, /\| not recorded \| not recorded \|/);
  assert.doesNotMatch(row, /solved_unaided/);
});

test('(gap 2) TL;DR over 120 chars is truncated to the first sentence at a word boundary with an ellipsis', () => {
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'knowledge', 'problems'), { recursive: true });

  const longTldr = 'This is a deliberately long TL;DR sentence that goes well past the one hundred and twenty character cutoff point so truncation kicks in. A second sentence that must never appear.';
  writeNote(dataRepo, 'two-sum', {
    title: 'Two Sum',
    pattern: 'arrays-hashing',
    outcome: 'solved_unaided',
    tldr: longTldr,
  });

  const r = katana(['knowledge', 'index'], { dataRepo });
  assert.equal(r.code, 0);
  const content = fs.readFileSync(path.join(dataRepo, 'knowledge', 'INDEX.md'), 'utf8');
  const row = content.split('\n').find((l) => l.includes('two-sum.md'));
  assert.doesNotMatch(row, /second sentence/);
  assert.match(row, /…/);
  const { firstSentence, truncateTldr } = require('../bin/lib/knowledge.cjs');
  const expected = truncateTldr(firstSentence(longTldr));
  assert.match(row, new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('(gap 2) a short single-sentence TL;DR renders verbatim with no ellipsis', () => {
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'knowledge', 'problems'), { recursive: true });

  writeNote(dataRepo, 'two-sum', {
    title: 'Two Sum',
    pattern: 'arrays-hashing',
    outcome: 'solved_unaided',
    tldr: 'Hash the complement as you scan once.',
  });

  const r = katana(['knowledge', 'index'], { dataRepo });
  const content = fs.readFileSync(path.join(dataRepo, 'knowledge', 'INDEX.md'), 'utf8');
  const row = content.split('\n').find((l) => l.includes('two-sum.md'));
  assert.match(row, /Hash the complement as you scan once\./);
  assert.doesNotMatch(row, /…/);
});

test('(gap 2) firstSentence/truncateTldr unit behavior', () => {
  const { firstSentence, truncateTldr } = require('../bin/lib/knowledge.cjs');
  assert.equal(firstSentence('First one. Second one.'), 'First one.');
  assert.equal(firstSentence('No terminator here'), 'No terminator here');
  const exact120 = 'a'.repeat(120);
  assert.equal(truncateTldr(exact120), exact120);
  const over120 = 'a'.repeat(130);
  const result = truncateTldr(over120);
  assert.ok(result.endsWith('…'));
  assert.ok(result.length <= 121);
});

test('a malformed note file (no frontmatter) is skipped, not fatal', () => {
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'knowledge', 'problems'), { recursive: true });

  writeNote(dataRepo, 'two-sum', {
    title: 'Two Sum',
    pattern: 'arrays-hashing',
    outcome: 'solved_unaided',
    tldr: 'Hash the complement as you scan once.',
  });
  fs.writeFileSync(
    path.join(dataRepo, 'knowledge', 'problems', 'broken.md'),
    '# Not a note\n\nNo frontmatter here.\n'
  );

  const r = katana(['knowledge', 'index'], { dataRepo });
  assert.equal(r.code, 0);

  const content = fs.readFileSync(path.join(dataRepo, 'knowledge', 'INDEX.md'), 'utf8');
  assert.match(content, /problems\/two-sum\.md/);
});
