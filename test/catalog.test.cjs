const test = require('node:test');
const assert = require('node:assert/strict');
const { katana, readJson } = require('./helpers.cjs');

test('blind75 list has 75 unique slugs mapped to known patterns', () => {
  const list = readJson('catalog/lists/blind75.json');
  const patterns = readJson('catalog/patterns.json').patterns;
  assert.equal(list.slugs.length, 75);
  assert.equal(new Set(list.slugs).size, 75);
  assert.deepEqual(list.slugs.slice(0, 3), ['two-sum', 'valid-anagram', 'contains-duplicate']);
  for (const slug of list.slugs) {
    assert.ok(patterns[list.pattern_of[slug]], `${slug} maps to an unknown pattern`);
  }
});

test('every catalog record carries the curated grader anchors', () => {
  const fs = require('fs');
  const path = require('path');
  const { ROOT } = require('./helpers.cjs');
  const dir = path.join(ROOT, 'catalog', 'problems');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const shard = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const [slug, rec] of Object.entries(shard.problems)) {
      assert.equal(rec.slug, slug);
      assert.ok(rec.required_edge_cases.length >= 3, `${slug} edge cases`);
      assert.ok(rec.common_wrong_approaches.length >= 2, `${slug} wrong approaches`);
      assert.ok(rec.restatement.length <= 600, `${slug} restatement too long`);
    }
  }
});

test('list reference resolves an authored problem', () => {
  const r = katana(['catalog', 'query', '--ref', 'blind75 #1']);
  assert.equal(r.json.found, true);
  assert.equal(r.json.matched_by, 'list');
  assert.equal(r.json.slug, 'two-sum');
});

// All 75 Blind75 slugs are authored now, so this exercises the same
// suggest_author routing via a URL reference to a slug with no record at
// all, rather than depending on the catalog staying permanently incomplete.
test('a URL reference to an unauthored slug routes to the catalog builder', () => {
  const r = katana(['catalog', 'query', '--ref', 'https://leetcode.com/problems/not-a-real-problem-xyz/']);
  assert.equal(r.json.found, false);
  assert.equal(r.json.suggest_author, true);
  assert.match(r.json.reason, /no catalog record for not-a-real-problem-xyz/);
});

test('list index past the end is out of range, not an authoring prompt', () => {
  const r = katana(['catalog', 'query', '--ref', 'blind75 #76']);
  assert.equal(r.json.found, false);
  assert.equal(r.json.suggest_author, undefined);
  assert.match(r.json.reason, /out of range/);
});

test('slug, title and URL references resolve', () => {
  assert.equal(katana(['catalog', 'query', '--ref', 'two-sum']).json.matched_by, 'slug');
  assert.equal(katana(['catalog', 'query', '--ref', 'Two Sum']).json.matched_by, 'title');
  assert.equal(
    katana(['catalog', 'query', '--ref', 'https://leetcode.com/problems/two-sum/']).json.matched_by,
    'url',
  );
});

test('pattern reference returns a drill set', () => {
  const r = katana(['catalog', 'query', '--ref', 'arrays & hashing']);
  assert.equal(r.json.matched_by, 'pattern');
  assert.ok(r.json.problems.includes('two-sum'));
});

// Upsert rejections all happen before any write, so these never touch the catalog.
const base = {
  slug: 'demo-problem', title: 'Demo', difficulty: 'easy', patterns: ['arrays-hashing'],
  url: 'https://leetcode.com/problems/demo-problem/', restatement: 'Return the thing.',
  signature: 'int demo(int[] a)', optimal_time: 'O(n)', optimal_space: 'O(1)',
  required_edge_cases: ['empty', 'single', 'duplicates'],
  common_wrong_approaches: ['a - slow', 'b - wrong'],
};
const upsert = (rec) => katana(['catalog', 'upsert', '--slug', 'demo-problem', '--json', JSON.stringify(rec)]);

test('upsert rejects a record missing curated fields', () => {
  const r = upsert({ ...base, optimal_time: '' });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /optimal_time/);
});

test('upsert rejects fewer than three edge cases', () => {
  const r = upsert({ ...base, required_edge_cases: ['a', 'b'] });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /required_edge_cases/);
});

test('upsert rejects an unknown pattern', () => {
  const r = upsert({ ...base, patterns: ['not-a-pattern'] });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /unknown pattern/);
});

test('upsert rejects a restatement that looks pasted', () => {
  const r = upsert({ ...base, restatement: 'Example 1: Input: [1] Output: 1' });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /pasted problem statement/);
});
