const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { katana, tempDataRepo } = require('./helpers.cjs');

test('append assigns a session and monotonic seq, recompute folds the log', () => {
  const dataRepo = tempDataRepo();
  const a = katana(['state', 'append', '--type', 'problem_selected', '--problem', 'two-sum',
    '--patterns', 'arrays-hashing', '--json', '{"ref":"blind75 #1","source":"interview"}'], { dataRepo });
  const b = katana(['state', 'append', '--type', 'interview_scored', '--problem', 'two-sum',
    '--patterns', 'arrays-hashing', '--json', '{"verdict":"PASS","signal":"hire"}'], { dataRepo });
  assert.equal(a.json.seq, 1);
  assert.equal(b.json.seq, 2);
  assert.equal(a.json.session, b.json.session);

  const r = katana(['state', 'recompute'], { dataRepo });
  assert.equal(r.json.events_consumed, 2);
  assert.equal(r.json.problems, 1);

  const lines = fs.readFileSync(path.join(dataRepo, 'state', 'events.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[1]).v, 1);
});

test('append rejects event types outside the closed vocabulary', () => {
  const r = katana(['state', 'append', '--type', 'made_up'], { dataRepo: tempDataRepo() });
  assert.notEqual(r.code, 0);
});

test('append rejects a payload that shadows an envelope key', () => {
  const r = katana(['state', 'append', '--type', 'session_started', '--json', '{"seq":99}'],
    { dataRepo: tempDataRepo() });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /envelope key/);
});

test('backend quiz events land under their own backend-* pattern key', () => {
  const dataRepo = tempDataRepo();
  katana(['state', 'append', '--type', 'quiz_graded', '--patterns', 'backend-concurrency',
    '--json', '{"entry":"backend","asked":5,"correct":4}'], { dataRepo });
  katana(['state', 'recompute'], { dataRepo });
  const r = katana(['state', 'read', '--patterns'], { dataRepo });
  assert.ok(r.json['backend-concurrency']);
});

test('backend-* patterns never get a band or recall_band key (BACK-03)', () => {
  const dataRepo = tempDataRepo();
  katana(['state', 'append', '--type', 'quiz_graded', '--patterns', 'backend-concurrency',
    '--json', '{"entry":"backend","asked":5,"correct":4}'], { dataRepo });
  katana(['state', 'recompute'], { dataRepo });
  const r = katana(['state', 'read', '--patterns'], { dataRepo });
  assert.ok(r.json['backend-concurrency']);
  assert.equal('band' in r.json['backend-concurrency'], false);
  assert.equal('recall_band' in r.json['backend-concurrency'], false);
});

test('(MAST-04/06) three solved_unaided attempts cross the observation floor and the band leaves attempted', () => {
  const dataRepo = tempDataRepo();
  for (const p of ['p1', 'p2', 'p3']) {
    katana(['state', 'append', '--type', 'attempt_finished', '--problem', p,
      '--patterns', 'two-pointers',
      '--json', '{"outcome":"solved_unaided","max_hint_depth":0,"duration_sec":600}'], { dataRepo });
  }
  katana(['state', 'recompute'], { dataRepo });
  const r = katana(['state', 'read', '--patterns'], { dataRepo });
  assert.equal(r.json['two-pointers'].obs_solve, 3);
  assert.notEqual(r.json['two-pointers'].band, 'attempted');
});

test('(MAST-06 floor) a single solved_unaided attempt still bands as attempted', () => {
  const dataRepo = tempDataRepo();
  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'p1',
    '--patterns', 'stack',
    '--json', '{"outcome":"solved_unaided","max_hint_depth":0,"duration_sec":600}'], { dataRepo });
  katana(['state', 'recompute'], { dataRepo });
  const r = katana(['state', 'read', '--patterns'], { dataRepo });
  assert.equal(r.json['stack'].band, 'attempted');
});

test('(MAST-12) a quiz-only streak raises recall_band without raising the solve band', () => {
  const dataRepo = tempDataRepo();
  for (let i = 0; i < 3; i++) {
    katana(['state', 'append', '--type', 'quiz_graded', '--patterns', 'greedy',
      '--json', '{"entry":"quiz","asked":4,"correct":4}'], { dataRepo });
  }
  katana(['state', 'recompute'], { dataRepo });
  const r = katana(['state', 'read', '--patterns'], { dataRepo });
  assert.ok(['attempted', 'unseen'].includes(r.json['greedy'].band));
  assert.notEqual(r.json['greedy'].recall_band, 'attempted');
  assert.notEqual(r.json['greedy'].recall_band, 'unseen');
});

test('(INT-05) an interview collapse caps the band one step down, lifted by a later solved attempt', () => {
  const dataRepo = tempDataRepo();
  for (const p of ['p1', 'p2', 'p3']) {
    katana(['state', 'append', '--type', 'attempt_finished', '--problem', p,
      '--patterns', 'tries',
      '--json', '{"outcome":"solved_unaided","max_hint_depth":0,"duration_sec":600}'], { dataRepo });
  }
  katana(['state', 'recompute'], { dataRepo });
  const before = katana(['state', 'read', '--patterns'], { dataRepo });
  const preBand = before.json['tries'].band;
  assert.ok(['independent', 'durable'].includes(preBand));

  katana(['state', 'append', '--type', 'interview_scored', '--problem', 'p1',
    '--patterns', 'tries', '--json', '{"verdict":"FAIL","signal":"no_hire"}'], { dataRepo });
  katana(['state', 'recompute'], { dataRepo });
  const afterCollapse = katana(['state', 'read', '--patterns'], { dataRepo });
  const order = ['unseen', 'attempted', 'guided', 'independent', 'durable'];
  const expectedCapped = order[Math.max(order.indexOf('attempted'), order.indexOf(preBand) - 1)];
  assert.equal(afterCollapse.json['tries'].band, expectedCapped);
  assert.equal(afterCollapse.json['tries'].interview_capped, true);

  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'p4',
    '--patterns', 'tries',
    '--json', '{"outcome":"solved_unaided","max_hint_depth":0,"duration_sec":600}'], { dataRepo });
  katana(['state', 'recompute'], { dataRepo });
  const afterLift = katana(['state', 'read', '--patterns'], { dataRepo });
  assert.equal(afterLift.json['tries'].band, preBand);
  assert.equal(afterLift.json['tries'].interview_capped, false);
});

test('(MAST-07) stalenessDecay is exported and returns a bounded positive decay past the grace period', () => {
  const { stalenessDecay } = require('../bin/lib/state.cjs');
  const decay = stalenessDecay(40);
  assert.ok(decay > 0);
  assert.ok(decay <= 30);
});

test('(INT-05/WR-01) applyInterviewCap never promotes an unseen or attempted band', () => {
  const { applyInterviewCap } = require('../bin/lib/state.cjs');
  const collapsed = { signal: 'no_hire', ts: '2026-01-01T00:00:00.000Z' };
  assert.equal(applyInterviewCap('unseen', collapsed, null), 'unseen');
  assert.equal(applyInterviewCap('attempted', collapsed, null), 'attempted');
});

test('(MAST-09/10) state read --due restricts to the single in-progress pattern during acquisition', () => {
  const dataRepo = tempDataRepo();
  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'p1',
    '--patterns', 'two-pointers',
    '--json', '{"outcome":"solved_unaided","max_hint_depth":0,"duration_sec":600}'], { dataRepo });
  katana(['state', 'recompute'], { dataRepo });
  const r = katana(['state', 'read', '--due'], { dataRepo });
  assert.equal(r.json.pattern, 'two-pointers');
  assert.equal(r.json.acquisition, true);
  assert.equal(r.json.withhold_label, false);
});

test('(MAST-08) weightedRandomPick is non-deterministic while still biased', () => {
  const { weightedRandomPick } = require('../bin/lib/state.cjs');
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    seen.add(weightedRandomPick([{ id: 'a', weight: 1 }, { id: 'b', weight: 99 }]));
  }
  assert.ok(seen.has('a'));
  assert.ok(seen.has('b'));
});

test('(gap 1) last_outcome/last_max_hint_depth track the most recent attempt, distinct from best_outcome', () => {
  const dataRepo = tempDataRepo();
  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'fixture-problem',
    '--patterns', 'arrays-hashing',
    '--json', '{"outcome":"solved_with_hints","max_hint_depth":2,"duration_sec":500}'], { dataRepo });
  katana(['state', 'append', '--type', 'attempt_finished', '--problem', 'fixture-problem',
    '--patterns', 'arrays-hashing',
    '--json', '{"outcome":"abandoned","max_hint_depth":4,"duration_sec":300}'], { dataRepo });
  katana(['state', 'recompute'], { dataRepo });
  const r = katana(['state', 'read', '--problem', 'fixture-problem'], { dataRepo });
  assert.equal(r.json.best_outcome, 'solved_with_hints');
  assert.equal(r.json.last_outcome, 'abandoned');
  assert.equal(r.json.last_max_hint_depth, 4);
});

test('(gap 1) last_verdict tracks the most recent test_run', () => {
  const dataRepo = tempDataRepo();
  katana(['state', 'append', '--type', 'test_run', '--problem', 'fixture-problem',
    '--patterns', 'arrays-hashing',
    '--json', '{"verdict":"FAIL","tests":2,"failures":1,"errors":0,"skipped":0}'], { dataRepo });
  katana(['state', 'append', '--type', 'test_run', '--problem', 'fixture-problem',
    '--patterns', 'arrays-hashing',
    '--json', '{"verdict":"PASS","tests":2,"failures":0,"errors":0,"skipped":0}'], { dataRepo });
  katana(['state', 'recompute'], { dataRepo });
  const r = katana(['state', 'read', '--problem', 'fixture-problem'], { dataRepo });
  assert.equal(r.json.last_verdict, 'PASS');
});

test('(gap 1) a problem with no events still returns last_outcome/last_max_hint_depth/last_verdict as null', () => {
  const dataRepo = tempDataRepo();
  const r = katana(['state', 'read', '--problem', 'never-touched'], { dataRepo });
  assert.equal(r.json.last_outcome, null);
  assert.equal(r.json.last_max_hint_depth, null);
  assert.equal(r.json.last_verdict, null);
});

test('(gap 1) OUTCOME_TYPES is exported as the frozen list of outcome keys', () => {
  const { OUTCOME_TYPES } = require('../bin/lib/state.cjs');
  assert.ok(Array.isArray(OUTCOME_TYPES));
  assert.ok(OUTCOME_TYPES.includes('solved_unaided'));
  assert.ok(OUTCOME_TYPES.includes('solved_with_hints'));
  assert.ok(OUTCOME_TYPES.includes('revealed'));
  assert.ok(OUTCOME_TYPES.includes('abandoned'));
  assert.ok(Object.isFrozen(OUTCOME_TYPES));
});

test('a data repo that is not a git repo is refused', () => {
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-nogit-'));
  const r = katana(['state', 'append', '--type', 'session_started'], { dataRepo: dir });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /not a git repository/);
});
