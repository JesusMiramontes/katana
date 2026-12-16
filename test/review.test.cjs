const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { katana, tempDataRepo } = require('./helpers.cjs');
const review = require('../bin/lib/review.cjs');

const HAS_MVN = spawnSync('mvn', ['-v'], { stdio: 'ignore' }).error === undefined;

const RECORDS = [
  { slug: 'two-sum', title: 'Two Sum', patterns: ['arrays-hashing'] },
  { slug: 'valid-anagram', title: 'Valid Anagram', patterns: ['arrays-hashing'] },
  { slug: 'same-tree', title: 'Same Tree', patterns: ['trees'] },
];

function ev(session, seq, event, extra = {}) {
  return { v: 1, ts: extra.ts || '2026-10-08T20:00:00.000Z', session, seq, event, ...extra };
}

test('review list recovers legacy untagged events only when the session is unambiguous', () => {
  // The owner's oldest session: only hint_used carried `problem`; attempt_finished had none.
  const events = [
    ev('s1', 1, 'scaffolded', { fqcn: 'katana.arrayshashing.TwoSumTest' }),
    ev('s1', 2, 'hint_used', { problem: 'two-sum', rung: 3 }),
    ev('s1', 3, 'review_recorded', { verdict: 'PASS' }),
    ev('s1', 4, 'attempt_finished', { outcome: 'solved_with_hints', max_hint_depth: 3, ts: '2026-10-08T22:04:28.000Z' }),
    // A session naming two problems: its untagged event is never guessed.
    ev('s2', 1, 'review_recorded', { problem: 'two-sum', verdict: 'PASS' }),
    ev('s2', 2, 'review_recorded', { verdict: 'PASS', dimensions: { correctness: 1, complexity: 1, idiomatic_java: 1 } }),
    ev('s2', 3, 'attempt_finished', { problem: 'valid-anagram', patterns: ['arrays-hashing'], outcome: 'solved_with_hints', max_hint_depth: 4, ts: '2026-10-14T10:07:16.000Z' }),
  ];
  const { rows, skipped_legacy } = review.buildRows({ events, records: RECORDS, now: Date.parse('2026-12-16T00:00:00Z') });
  const two = rows.find((r) => r.slug === 'two-sum');
  assert.ok(two, 'two-sum recovered from its session');
  assert.equal(two.times_solved, 1);
  assert.equal(two.last_outcome, 'solved_with_hints');
  assert.equal(two.pattern, 'arrays-hashing', 'pattern falls back to the catalog');
  assert.equal(two.last_dimensions, null, 'the ambiguous 1/1/1 review is not attributed to two-sum');
  assert.equal(skipped_legacy, 1);
  assert.equal(two.days_ago, 68);
});

test('review list counts re-solves, ignores abandoned-only problems and follow-up attempts', () => {
  const events = [
    ev('a', 1, 'attempt_finished', { problem: 'same-tree', outcome: 'solved_unaided', ts: '2026-12-01T00:00:00Z' }),
    ev('b', 1, 'attempt_finished', { problem: 'same-tree', outcome: 'solved_with_hints', max_hint_depth: 1, ts: '2026-12-10T00:00:00Z' }),
    ev('c', 1, 'attempt_finished', { problem: 'valid-anagram', outcome: 'abandoned', ts: '2026-12-11T00:00:00Z' }),
    ev('d', 1, 'attempt_finished', { problem: 'two-sum', outcome: 'solved_unaided', ts: '2026-12-12T00:00:00Z', flow: 'followup', variant: 'two-sum--x' }),
    ev('e', 1, 'followup_finished', { problem: 'same-tree', outcome: 'declined' }),
  ];
  const { rows } = review.buildRows({ events, records: RECORDS });
  assert.deepEqual(rows.map((r) => r.slug), ['same-tree']);
  assert.equal(rows[0].times_solved, 2);
  assert.equal(rows[0].last_outcome, 'solved_with_hints');
  assert.equal(rows[0].followup_status, 'declined');
});

test('sorts: age oldest first, grade weakest first', () => {
  const rows = [
    { slug: 'a', last_solved_at: '2026-12-10', last_outcome: 'solved_unaided', last_max_hint_depth: 0, pattern: 'trees' },
    { slug: 'b', last_solved_at: '2026-11-01', last_outcome: 'solved_with_hints', last_max_hint_depth: 5, pattern: 'arrays-hashing' },
    { slug: 'c', last_solved_at: '2026-12-01', last_outcome: 'solved_with_hints', last_max_hint_depth: 2, last_dimensions: { correctness: 2, complexity: 4, idiomatic_java: 4 }, pattern: 'stack' },
  ];
  assert.deepEqual(review.sortRows(rows, 'age').map((r) => r.slug), ['b', 'c', 'a']);
  assert.deepEqual(review.sortRows(rows, 'grade').map((r) => r.slug), ['b', 'c', 'a']);
});

test('suggest is deterministic, skips the cooldown window and explains itself', () => {
  const rows = [
    { slug: 'fresh', days_ago: 1, last_solved_at: '2026-12-15', last_outcome: 'revealed' },
    { slug: 'old', days_ago: 40, last_solved_at: '2026-11-06', last_outcome: 'solved_unaided', last_max_hint_depth: 0 },
    { slug: 'weak', days_ago: 10, last_solved_at: '2026-12-06', last_outcome: 'solved_with_hints', last_max_hint_depth: 5 },
  ];
  const a = review.suggest(rows);
  const b = review.suggest(rows);
  assert.deepEqual(a, b);
  assert.notEqual(a.suggestion.slug, 'fresh');
  assert.ok(a.reason.length > 0);
});

test('review list CLI renders grade words and never a percentage', () => {
  const dataRepo = tempDataRepo();
  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'two-sum', '--patterns', 'arrays-hashing',
    '--json', '{"outcome":"solved_with_hints","max_hint_depth":3,"duration_sec":60}'], { dataRepo });
  const r = katana(['review', 'list', '--sort', 'grade'], { dataRepo });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.count, 1);
  assert.match(r.json.problems[0].grade, /solved with hints, hint rung 3/);
  assert.doesNotMatch(JSON.stringify(r.json), /%/);
  assert.notEqual(katana(['review', 'list', '--sort', 'score'], { dataRepo }).code, 0);
});

// ─── prepare / blind-pair / restore (need mvn: prepare scaffolds and compiles) ─────

function solvedTwoSum(dataRepo) {
  const s = katana(['scaffold', 'problem', '--slug', 'two-sum'], { dataRepo });
  assert.equal(s.json.scaffolded, true, JSON.stringify(s.json));
  const sol = s.json.solution;
  const src = fs.readFileSync(sol, 'utf8').replace(/throw new UnsupportedOperationException\([^)]*\);/,
    'java.util.Map<Integer,Integer> m = new java.util.HashMap<>();\n        for (int i = 0; i < nums.length; i++) {\n            Integer j = m.get(target - nums[i]);\n            if (j != null) return new int[]{j, i};\n            m.put(nums[i], i);\n        }\n        return new int[0];');
  fs.writeFileSync(sol, src);
  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'two-sum', '--patterns', 'arrays-hashing',
    '--json', '{"outcome":"solved_with_hints","max_hint_depth":2,"duration_sec":60}'], { dataRepo });
  return { sol, original: src, test: s.json.test };
}

test('prepare puts the old solution aside as .java.txt, keeps the test, and is idempotent', (t) => {
  if (!HAS_MVN) { t.skip('mvn not on PATH'); return; }
  const dataRepo = tempDataRepo();
  const { sol, original, test: testPath } = solvedTwoSum(dataRepo);
  const testBefore = fs.readFileSync(testPath, 'utf8');
  assert.notEqual(katana(['review', 'prepare', '--slug', 'two-sum'], { dataRepo }).code, 0, 'needs review start');
  katana(['review', 'start', '--slug', 'two-sum'], { dataRepo });
  const p = katana(['review', 'prepare', '--slug', 'two-sum'], { dataRepo });
  assert.equal(p.code, 0, p.stderr + p.stdout);
  assert.match(p.json.archived, /^practice\/archive\/two-sum\/.*-TwoSum\.java\.txt$/);
  assert.equal(fs.readFileSync(path.join(dataRepo, p.json.archived), 'utf8'), original);
  assert.notEqual(fs.readFileSync(sol, 'utf8'), original, 'a fresh stub replaced it');
  assert.equal(fs.readFileSync(testPath, 'utf8'), testBefore, 'the test file is kept');
  assert.equal(p.json.review_baseline.outcome, 'solved_with_hints');

  const again = katana(['review', 'prepare', '--slug', 'two-sum'], { dataRepo });
  assert.equal(again.json.archived, p.json.archived);
  assert.equal(fs.readdirSync(path.join(dataRepo, 'practice', 'archive', 'two-sum')).length, 1, 'no second archive');
});

test('prepare refuses to put aside an untouched stub', (t) => {
  if (!HAS_MVN) { t.skip('mvn not on PATH'); return; }
  const dataRepo = tempDataRepo();
  katana(['scaffold', 'problem', '--slug', 'two-sum'], { dataRepo });
  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'two-sum', '--json', '{"outcome":"revealed"}'], { dataRepo });
  katana(['review', 'start', '--slug', 'two-sum'], { dataRepo });
  const p = katana(['review', 'prepare', '--slug', 'two-sum'], { dataRepo });
  assert.notEqual(p.code, 0);
  assert.match(p.stderr, /untouched stub/);
});

test('blind-pair hides which is old; restore swaps without losing either file, once', (t) => {
  if (!HAS_MVN) { t.skip('mvn not on PATH'); return; }
  const dataRepo = tempDataRepo();
  const { sol, original } = solvedTwoSum(dataRepo);
  katana(['review', 'start', '--slug', 'two-sum'], { dataRepo });
  const p = katana(['review', 'prepare', '--slug', 'two-sum'], { dataRepo });
  const fresh = fs.readFileSync(sol, 'utf8').replace(/throw new UnsupportedOperationException\([^)]*\);/, 'return new int[]{0, 1}; // brute');
  fs.writeFileSync(sol, fresh);

  const bp = katana(['review', 'blind-pair', '--slug', 'two-sum'], { dataRepo });
  assert.equal(bp.code, 0, bp.stderr);
  assert.ok(bp.json.a.includes(path.join('state', 'scratch', 'blind-')));
  assert.deepEqual(Object.values(bp.json.mapping).sort(), ['new', 'old']);
  assert.equal(bp.json.identical, false);
  assert.doesNotMatch(fs.readFileSync(bp.json.a, 'utf8') + fs.readFileSync(bp.json.b, 'utf8'), /\/\/|\/\*/, 'comments stripped');
  assert.equal(fs.readdirSync(path.dirname(bp.json.a)).length, 2, 'no mapping file on disk');

  assert.notEqual(katana(['review', 'restore', '--slug', 'two-sum'], { dataRepo }).code, 0, 'restore waits for the comparison');
  katana(['session', 'checkpoint', '--completed', 'review_compared'], { dataRepo });
  const r = katana(['review', 'restore', '--slug', 'two-sum'], { dataRepo });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.readFileSync(sol, 'utf8'), original, 'old solution is back');
  assert.equal(fs.readFileSync(path.join(dataRepo, r.json.new_archive), 'utf8'), fresh, 'new solution archived, not lost');
  assert.ok(fs.existsSync(path.join(dataRepo, p.json.archived)), 'old archive copy kept');

  const again = katana(['review', 'restore', '--slug', 'two-sum'], { dataRepo });
  assert.equal(again.json.already, true);
  assert.equal(fs.readFileSync(sol, 'utf8'), original, 'a second restore never swaps back');

  assert.equal(katana(['review', 'blind-pair', '--cleanup'], { dataRepo }).json.cleaned, 1);
});

test('restore --abandon works before any comparison', (t) => {
  if (!HAS_MVN) { t.skip('mvn not on PATH'); return; }
  const dataRepo = tempDataRepo();
  const { sol, original } = solvedTwoSum(dataRepo);
  katana(['review', 'start', '--slug', 'two-sum'], { dataRepo });
  katana(['review', 'prepare', '--slug', 'two-sum'], { dataRepo });
  const r = katana(['review', 'restore', '--slug', 'two-sum', '--abandon'], { dataRepo });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.readFileSync(sol, 'utf8'), original);
});
