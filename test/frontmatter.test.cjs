const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { katana, tempDataRepo } = require('./helpers.cjs');

function writeNote(dataRepo, slug, overrides = {}) {
  const notePath = path.join(dataRepo, 'knowledge', 'problems', `${slug}.md`);
  const fm = Object.assign({
    title: 'Fixture Problem',
    patterns: 'arrays-hashing',
    difficulty: 'medium',
    attempt: 1,
    outcome: 'solved_unaided',
    max_hint_depth: 0,
    verdict: 'FAIL',
    date: '2026-12-09',
    solution: `/abs/path/${slug}.java`,
    url: `https://leetcode.com/problems/${slug}/`,
  }, overrides);
  const content = `---
problem: ${slug}
title: ${fm.title}
patterns: [${fm.patterns}]
difficulty: ${fm.difficulty}
attempt: ${fm.attempt}
outcome: ${fm.outcome}
max_hint_depth: ${fm.max_hint_depth}
verdict: ${fm.verdict}
date: ${fm.date}
solution: ${fm.solution}
url: ${fm.url}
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

Stub TL;DR for ${slug}.

## ELI5

Stub eli5 for ${slug}.
`;
  fs.mkdirSync(path.dirname(notePath), { recursive: true });
  fs.writeFileSync(notePath, content, 'utf-8');
  return notePath;
}

test('(gap 1) single-slug repair rewrites exactly the four managed fields from the event log', () => {
  const dataRepo = tempDataRepo();
  const notePath = writeNote(dataRepo, 'fixture-problem', {
    outcome: 'solved_unaided', max_hint_depth: 0, verdict: 'FAIL', attempt: 1,
  });
  const before = fs.readFileSync(notePath, 'utf-8');

  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'fixture-problem',
    '--patterns', 'arrays-hashing',
    '--json', '{"outcome":"solved_with_hints","max_hint_depth":2,"duration_sec":400}'], { dataRepo });
  katana(['state', 'append', '--type', 'test_run', '--problem', 'fixture-problem',
    '--patterns', 'arrays-hashing',
    '--json', '{"verdict":"PASS","tests":3,"failures":0,"errors":0,"skipped":0}'], { dataRepo });

  const r = katana(['repair-frontmatter', '--problem', 'fixture-problem'], { dataRepo });
  assert.equal(r.code, 0);
  assert.equal(r.json.notes[0].changed, true);

  const after = fs.readFileSync(notePath, 'utf-8');
  assert.match(after, /^outcome: solved_with_hints$/m);
  assert.match(after, /^max_hint_depth: 2$/m);
  assert.match(after, /^verdict: PASS$/m);
  assert.match(after, /^attempt: 1$/m);

  // Every other frontmatter line and the entire body are byte-identical.
  const beforeLines = before.split('\n');
  const afterLines = after.split('\n');
  assert.equal(beforeLines.length, afterLines.length);
  const managedPrefixes = ['outcome:', 'max_hint_depth:', 'verdict:', 'attempt:'];
  for (let i = 0; i < beforeLines.length; i++) {
    if (managedPrefixes.some((p) => beforeLines[i].startsWith(p))) continue;
    assert.equal(afterLines[i], beforeLines[i], `line ${i} should be unchanged`);
  }
});

test('(gap 1) repair-frontmatter is idempotent on a second run with no new events', () => {
  const dataRepo = tempDataRepo();
  const notePath = writeNote(dataRepo, 'fixture-problem', {
    outcome: 'solved_unaided', max_hint_depth: 0, verdict: 'FAIL', attempt: 1,
  });

  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'fixture-problem',
    '--patterns', 'arrays-hashing',
    '--json', '{"outcome":"solved_with_hints","max_hint_depth":2,"duration_sec":400}'], { dataRepo });
  katana(['state', 'append', '--type', 'test_run', '--problem', 'fixture-problem',
    '--patterns', 'arrays-hashing',
    '--json', '{"verdict":"PASS","tests":3,"failures":0,"errors":0,"skipped":0}'], { dataRepo });

  katana(['repair-frontmatter', '--problem', 'fixture-problem'], { dataRepo });
  const afterFirst = fs.readFileSync(notePath, 'utf-8');

  const r2 = katana(['repair-frontmatter', '--problem', 'fixture-problem'], { dataRepo });
  assert.equal(r2.json.notes[0].changed, false);
  const afterSecond = fs.readFileSync(notePath, 'utf-8');
  assert.equal(afterSecond, afterFirst);
});

test('(gap 1) full-repo repair fixes every note under knowledge/problems', () => {
  const dataRepo = tempDataRepo();
  writeNote(dataRepo, 'problem-a', { outcome: 'solved_unaided', max_hint_depth: 0, verdict: 'FAIL', attempt: 1 });
  writeNote(dataRepo, 'problem-b', { outcome: 'solved_unaided', max_hint_depth: 0, verdict: 'FAIL', attempt: 1 });

  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'problem-a',
    '--patterns', 'arrays-hashing',
    '--json', '{"outcome":"revealed","max_hint_depth":5,"duration_sec":800}'], { dataRepo });
  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'problem-b',
    '--patterns', 'arrays-hashing',
    '--json', '{"outcome":"abandoned","max_hint_depth":3,"duration_sec":200}'], { dataRepo });

  const r = katana(['repair-frontmatter'], { dataRepo });
  assert.equal(r.code, 0);
  const bySlug = Object.fromEntries(r.json.notes.map((n) => [n.slug, n]));
  assert.equal(bySlug['problem-a'].changed, true);
  assert.equal(bySlug['problem-b'].changed, true);

  const noteA = fs.readFileSync(path.join(dataRepo, 'knowledge', 'problems', 'problem-a.md'), 'utf-8');
  const noteB = fs.readFileSync(path.join(dataRepo, 'knowledge', 'problems', 'problem-b.md'), 'utf-8');
  assert.match(noteA, /^outcome: revealed$/m);
  assert.match(noteB, /^outcome: abandoned$/m);
});

test('(gap 1) a slug with zero events is skipped without crashing, file left untouched', () => {
  const dataRepo = tempDataRepo();
  const notePath = writeNote(dataRepo, 'never-touched', {
    outcome: 'solved_unaided', max_hint_depth: 0, verdict: 'FAIL', attempt: 1,
  });
  const before = fs.readFileSync(notePath, 'utf-8');

  const r = katana(['repair-frontmatter', '--problem', 'never-touched'], { dataRepo });
  assert.equal(r.code, 0);
  assert.equal(r.json.notes[0].skipped, true);

  const after = fs.readFileSync(notePath, 'utf-8');
  assert.equal(after, before);
});
