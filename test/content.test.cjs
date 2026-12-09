const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { katana, readJson, tempDataRepo } = require('./helpers.cjs');

test('backend topics: every topic has a name and at least five facts', () => {
  const { topics } = readJson('catalog/backend/topics.json');
  assert.ok(Object.keys(topics).length >= 8);
  for (const [slug, t] of Object.entries(topics)) {
    assert.match(slug, /^[a-z0-9-]+$/);
    assert.ok(t.name, `${slug} name`);
    assert.ok(t.facts.length >= 5, `${slug} has ${t.facts.length} facts`);
  }
});

for (const file of ['katana/references/interview-rubric.md', 'katana/references/review-rubric.md']) {
  test(`${file} meets the section contract`, () => {
    const r = katana(['validate-md', file]);
    assert.equal(r.json.valid, true, JSON.stringify(r.json.findings));
  });
}

const FIXTURE_WITH_MISTAKES = `---
problem: fixture-problem
title: Fixture Problem
patterns: [arrays-hashing]
difficulty: medium
attempt: 1
outcome: solved_with_hints
max_hint_depth: 2
verdict: PASS
date: 2026-12-09
solution: /abs/path/fixture-problem.java
url: https://leetcode.com/problems/fixture-problem/
---

## What is?

A short fixture restatement.

## Info

The mechanism hashes seen values while scanning once, using a set as the invariant that makes
lookup O(1) and the whole pass O(n), the dominating operation.

### Mistakes and counterexamples

Input [1,2,3] expected true, actual false -- off-by-one in the loop bound.

### Reference solution

\`\`\`java
boolean solve(int[] nums) {
    java.util.Set<Integer> seen = new java.util.HashSet<>();
    for (int n : nums) {
        if (!seen.add(n)) return true;
    }
    return false;
}
\`\`\`

### Say it in an interview

Ask whether the array can be empty or contain duplicates by design.
Brute force is O(n^2) pairwise comparison.
Optimal idea: hash every value seen so far.
Complexity is O(n), dominated by the single pass and O(1) hash lookups.

## Key takeaways

- When you need "has this been seen before," reach for a hash set
- A single pass with a set beats nested loops for membership checks
- Name the dominating operation explicitly when stating complexity

## TL;DR

Hash as you scan; a repeat means true.

## ELI5

You remember every friend you've met at a party, and shout when you see one again.
`;

test('a problem note with the three new Info sub-sections passes the section contract', () => {
  const dataRepo = tempDataRepo();
  const problemsDir = path.join(dataRepo, 'knowledge', 'problems');
  fs.mkdirSync(problemsDir, { recursive: true });
  const fixturePath = path.join(problemsDir, 'fixture-problem.md');
  fs.writeFileSync(fixturePath, FIXTURE_WITH_MISTAKES, 'utf-8');

  const r = katana(['validate-md', fixturePath], { dataRepo });
  assert.equal(r.json.valid, true, JSON.stringify(r.json.findings));
});

test('the same fixture with the Mistakes sub-section omitted entirely still passes', () => {
  const dataRepo = tempDataRepo();
  const problemsDir = path.join(dataRepo, 'knowledge', 'problems');
  fs.mkdirSync(problemsDir, { recursive: true });
  const withoutMistakes = FIXTURE_WITH_MISTAKES.replace(
    /### Mistakes and counterexamples\n\nInput \[1,2,3\] expected true, actual false -- off-by-one in the loop bound\.\n\n/,
    ''
  );
  assert.notEqual(withoutMistakes, FIXTURE_WITH_MISTAKES);
  const fixturePath = path.join(problemsDir, 'fixture-problem.md');
  fs.writeFileSync(fixturePath, withoutMistakes, 'utf-8');

  const r = katana(['validate-md', fixturePath], { dataRepo });
  assert.equal(r.json.valid, true, JSON.stringify(r.json.findings));
});
