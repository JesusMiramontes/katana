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
