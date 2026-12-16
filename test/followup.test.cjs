const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { katana, tempDataRepo } = require('./helpers.cjs');

const HAS_MVN = spawnSync('mvn', ['-v'], { stdio: 'ignore' }).error === undefined;

function solved(dataRepo, slug = 'two-sum') {
  katana(['state', 'append', '--type', 'attempt_finished', '--problem', slug, '--patterns', 'arrays-hashing',
    '--json', '{"outcome":"solved_with_hints","max_hint_depth":2,"duration_sec":60}'], { dataRepo });
}

function events(dataRepo) {
  return fs.readFileSync(path.join(dataRepo, 'state', 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
}

const SELECT = ['followup', 'select', '--slug', 'two-sum', '--id', 'no-hashmap',
  '--method', 'int[] twoSumNoHashMap(int[] nums, int target)', '--constraint', 'solve it without a HashMap or HashSet'];

test('followup start needs a solved problem and opens a stamped run', () => {
  const dataRepo = tempDataRepo();
  assert.notEqual(katana(['followup', 'start', '--slug', 'two-sum'], { dataRepo }).code, 0);
  solved(dataRepo);
  const r = katana(['followup', 'start', '--slug', 'two-sum'], { dataRepo });
  assert.equal(r.code, 0, r.stderr);
  const started = events(dataRepo).find((e) => e.event === 'session_started');
  assert.equal(started.flow, 'followup', 'the run start itself is stamped');
  const resume = katana(['session', 'resume'], { dataRepo });
  assert.equal(resume.json.flow, 'followup');
});

test('select validates the signature, can be replaced before prepare, and sets the variant', () => {
  const dataRepo = tempDataRepo();
  solved(dataRepo);
  katana(['followup', 'start', '--slug', 'two-sum'], { dataRepo });
  const bad = katana(['followup', 'select', '--slug', 'two-sum', '--id', 'x', '--method', 'not a signature', '--constraint', 'c'], { dataRepo });
  assert.notEqual(bad.code, 0);
  const a = katana(['followup', 'select', '--slug', 'two-sum', '--id', 'one-pass', '--method', 'int[] twoSumOnePass(int[] nums, int target)', '--constraint', 'a single pass'], { dataRepo });
  assert.equal(a.json.variant, 'two-sum--one-pass');
  const b = katana(SELECT, { dataRepo });
  assert.equal(b.code, 0, b.stderr);
  assert.equal(b.json.variant, 'two-sum--no-hashmap');
  assert.equal(b.json.class, 'TwoSumFollowupNoHashmap');
});

test('decline is recorded once per run and never stamped', () => {
  const dataRepo = tempDataRepo();
  solved(dataRepo);
  const one = katana(['followup', 'decline', '--slug', 'two-sum'], { dataRepo });
  assert.equal(one.json.already, false);
  const declined = events(dataRepo).filter((e) => e.event === 'followup_finished');
  assert.equal(declined.length, 1);
  assert.equal(declined[0].flow, undefined);
  assert.equal(declined[0].patterns, undefined);
  const list = katana(['review', 'list'], { dataRepo });
  assert.equal(list.json.problems[0].followup_status, 'declined');
});

test('followup note upserts one row per id outside knowledge/problems', () => {
  const dataRepo = tempDataRepo();
  const j = (o) => JSON.stringify({ id: 'no-sort', constraint: 'no sort', approach: 'counting', complexity: 'O(n) / O(1)', outcome: o });
  katana(['followup', 'note', '--slug', 'two-sum', '--json', j('solved_with_hints')], { dataRepo });
  const r = katana(['followup', 'note', '--slug', 'two-sum', '--json', j('solved_unaided')], { dataRepo });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.json.path.includes(path.join('knowledge', 'followups')));
  const md = fs.readFileSync(r.json.path, 'utf8');
  assert.equal((md.match(/\| no-sort \|/g) || []).length, 1);
  assert.match(md, /solved_unaided/);
});

test('prepare creates the follow-up class and test beside the original; test runs only with --followup', (t) => {
  if (!HAS_MVN) { t.skip('mvn not on PATH'); return; }
  const dataRepo = tempDataRepo();
  const s = katana(['scaffold', 'problem', '--slug', 'two-sum'], { dataRepo });
  const originalBefore = fs.readFileSync(s.json.solution, 'utf8');
  solved(dataRepo);
  katana(['followup', 'start', '--slug', 'two-sum'], { dataRepo });
  katana(SELECT, { dataRepo });
  const p = katana(['followup', 'prepare', '--slug', 'two-sum', '--edge-cases', '["no pair exists","duplicates"]'], { dataRepo });
  assert.equal(p.code, 0, p.stderr + p.stdout);
  assert.match(p.json.solution, /TwoSumFollowupNoHashmap\.java$/);
  assert.match(fs.readFileSync(p.json.solution, 'utf8'), /twoSumNoHashMap\(int\[\] nums, int target\)/);
  assert.equal(p.json.placeholders_remaining, 2);
  assert.equal(fs.readFileSync(s.json.solution, 'utf8'), originalBefore, 'the original class is untouched');
  const vr = JSON.parse(fs.readFileSync(p.json.variant_record, 'utf8'));
  assert.match(vr.restatement, /without a HashMap/);
  assert.equal(vr.signature, 'int[] twoSumNoHashMap(int[] nums, int target)');

  const resume = katana(['session', 'resume'], { dataRepo });
  assert.ok(resume.json.completed_steps.includes('scaffolded'));
  assert.equal(resume.json.variant_record, p.json.variant_record);
  assert.notEqual(katana(SELECT, { dataRepo }).code, 0, 'no re-select once prepared');

  const plain = katana(['test', 'two-sum'], { dataRepo });
  assert.notEqual(plain.code, 0);
  assert.match(plain.stderr, /--followup no-hashmap/);
  const wrong = katana(['test', 'two-sum', '--followup', 'other'], { dataRepo });
  assert.notEqual(wrong.code, 0);
  const run = katana(['test', 'two-sum', '--followup', 'no-hashmap'], { dataRepo });
  assert.equal(run.json.fqcn, 'katana.arrayshashing.TwoSumFollowupNoHashmapTest');
  assert.equal(run.json.verdict, 'FAIL', JSON.stringify(run.json));
  const standalone = katana(['test', 'two-sum', '--standalone'], { dataRepo });
  assert.equal(standalone.json.fqcn, 'katana.arrayshashing.TwoSumTest');

  // A used id cannot be picked again on a later follow-up.
  katana(['state', 'append', '--type', 'followup_finished', '--problem', 'two-sum', '--json', '{"followup_id":"no-hashmap","outcome":"solved_unaided"}'], { dataRepo });
  katana(['session', 'archive'], { dataRepo });
  katana(['followup', 'start', '--slug', 'two-sum'], { dataRepo });
  const reuse = katana(SELECT, { dataRepo });
  assert.notEqual(reuse.code, 0);
  assert.match(reuse.stderr, /no-hashmap-2/);
});

test('a finished follow-up leaves mastery and the review list results unchanged', () => {
  const dataRepo = tempDataRepo();
  solved(dataRepo);
  katana(['state', 'recompute'], { dataRepo });
  const before = JSON.parse(fs.readFileSync(path.join(dataRepo, 'state', 'mastery.json'), 'utf8'));
  katana(['followup', 'start', '--slug', 'two-sum'], { dataRepo });
  katana(SELECT, { dataRepo });
  for (const [type, json] of [
    ['hint_used', { rung: 4, requested: true }],
    ['test_run', { verdict: 'PASS', tests: 3, failures: 0, errors: 0, skipped: 0 }],
    ['review_recorded', { verdict: 'PASS', dimensions: { correctness: 2, complexity: 2, idiomatic_java: 2 } }],
    ['followup_finished', { followup_id: 'no-hashmap', outcome: 'solved_with_hints', max_hint_depth: 4 }],
  ]) {
    katana(['state', 'append', '--type', type, '--problem', 'two-sum', '--json', JSON.stringify(json)], { dataRepo });
  }
  katana(['session', 'archive'], { dataRepo });
  katana(['state', 'recompute'], { dataRepo });
  const after = JSON.parse(fs.readFileSync(path.join(dataRepo, 'state', 'mastery.json'), 'utf8'));
  delete before.events_sha; delete after.events_sha;
  delete before.generated_at; delete after.generated_at;
  delete before.events_consumed; delete after.events_consumed;
  assert.deepEqual(after, before);
  const row = katana(['review', 'list'], { dataRepo }).json.problems[0];
  assert.equal(row.followup_status, 'done (1)');
  assert.equal(row.last_dimensions, null, 'the follow-up review levels are not the problem\'s');
});
