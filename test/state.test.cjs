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

// ─── claude_session_id stamping (the environment-read, never shell-expanded) ──

const VALID_UUID = '4f8b1c2e-9a3d-4e5f-8a1b-2c3d4e5f6a7b';

function readLastEvent(dataRepo) {
  const lines = fs.readFileSync(path.join(dataRepo, 'state', 'events.jsonl'), 'utf8').trim().split('\n');
  return JSON.parse(lines[lines.length - 1]);
}

// Runs fn() with CLAUDE_CODE_SESSION_ID set in this process's env for the duration of the
// call (katana()'s helper copies process.env per call), restoring the prior value after.
function withClaudeSessionId(value, fn) {
  const had = Object.prototype.hasOwnProperty.call(process.env, 'CLAUDE_CODE_SESSION_ID');
  const prior = process.env.CLAUDE_CODE_SESSION_ID;
  if (value === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
  else process.env.CLAUDE_CODE_SESSION_ID = value;
  try {
    return fn();
  } finally {
    if (had) process.env.CLAUDE_CODE_SESSION_ID = prior;
    else delete process.env.CLAUDE_CODE_SESSION_ID;
  }
}

test('append accepts session_resumed, the sixteenth event type', () => {
  const dataRepo = tempDataRepo();
  const r = katana(['state', 'append', '--type', 'session_resumed'], { dataRepo });
  assert.equal(r.code, 0, `exit code: ${r.stderr}`);
  assert.equal(readLastEvent(dataRepo).event, 'session_resumed');
});

test('a valid CLAUDE_CODE_SESSION_ID is stamped onto session_started', () => {
  const dataRepo = tempDataRepo();
  withClaudeSessionId(VALID_UUID, () => {
    const r = katana(['state', 'append', '--type', 'session_started'], { dataRepo });
    assert.equal(r.code, 0, `exit code: ${r.stderr}`);
  });
  assert.equal(readLastEvent(dataRepo).claude_session_id, VALID_UUID);
});

test('a valid CLAUDE_CODE_SESSION_ID is stamped onto session_resumed', () => {
  const dataRepo = tempDataRepo();
  withClaudeSessionId(VALID_UUID, () => {
    const r = katana(['state', 'append', '--type', 'session_resumed'], { dataRepo });
    assert.equal(r.code, 0, `exit code: ${r.stderr}`);
  });
  assert.equal(readLastEvent(dataRepo).claude_session_id, VALID_UUID);
});

test('an unset CLAUDE_CODE_SESSION_ID omits the key entirely, never null or empty', () => {
  const dataRepo = tempDataRepo();
  withClaudeSessionId(undefined, () => {
    katana(['state', 'append', '--type', 'session_started'], { dataRepo });
  });
  const event = readLastEvent(dataRepo);
  assert.equal(Object.prototype.hasOwnProperty.call(event, 'claude_session_id'), false,
    'claude_session_id must be absent, not null/empty, when the environment supplies none');
});

test('a malformed CLAUDE_CODE_SESSION_ID omits the key and the append still succeeds', () => {
  const dataRepo = tempDataRepo();
  let r;
  withClaudeSessionId('../../etc/passwd', () => {
    r = katana(['state', 'append', '--type', 'session_started'], { dataRepo });
  });
  assert.equal(r.code, 0, `exit code: ${r.stderr}`);
  const event = readLastEvent(dataRepo);
  assert.equal(Object.prototype.hasOwnProperty.call(event, 'claude_session_id'), false,
    'a path-traversal-shaped value must never reach the log');
});

test('claude_session_id is not stamped on event types outside session_started/session_resumed', () => {
  const dataRepo = tempDataRepo();
  withClaudeSessionId(VALID_UUID, () => {
    katana(['state', 'append', '--type', 'test_run'], { dataRepo });
  });
  const event = readLastEvent(dataRepo);
  assert.equal(Object.prototype.hasOwnProperty.call(event, 'claude_session_id'), false,
    'only session_started and session_resumed may carry claude_session_id');
});

test('an explicit --json claude_session_id wins over the environment value', () => {
  const dataRepo = tempDataRepo();
  const explicit = '00000000-0000-0000-0000-000000000000';
  withClaudeSessionId(VALID_UUID, () => {
    katana(['state', 'append', '--type', 'session_started', '--json',
      JSON.stringify({ claude_session_id: explicit })], { dataRepo });
  });
  assert.equal(readLastEvent(dataRepo).claude_session_id, explicit,
    'an explicit --json value is a deliberate override of the ambient environment value');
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

// ─── sessionStats (D-13, --session-stats) ──────────────────────────────────────

const ev = (session, seq, event, minutes, extra = {}) => ({
  v: 1, ts: new Date(Date.parse('2026-12-01T10:00:00.000Z') + minutes * 60000).toISOString(),
  session, seq, event, ...extra,
});

test('sessionStats drops a single gap over 15 minutes as idle', () => {
  const { sessionStats } = require('../bin/lib/state.cjs');
  // Three identical-shape sessions (events at 0, 5, 40, 45 minutes), each with one
  // deliberate 35-minute gap (5 -> 40) that must be excluded as idle. If the gap were
  // NOT excluded, active minutes would be 45 for each; the median asserted below (10)
  // proves it was dropped.
  const makeSession = (sessionId) => [
    ev(sessionId, 1, 'session_started', 0),
    ev(sessionId, 2, 'mode_selected', 5, { mode: 'attempt', evidence: 'x', quick: true }),
    ev(sessionId, 3, 'test_run', 40),
    ev(sessionId, 4, 'session_ended', 45),
  ];
  const events = [...makeSession('s-1'), ...makeSession('s-2'), ...makeSession('s-3')];
  const stats = sessionStats(events);
  assert.equal(stats.quick.n, 3, 'three quick sessions');
  assert.equal(
    stats.quick.median_active_min, 10,
    'active minutes are 5 (0->5) + 5 (40->45) = 10; the 35-minute gap (5->40) is dropped, not 45'
  );
});

test('sessionStats reports insufficient evidence below three sessions', () => {
  const { sessionStats } = require('../bin/lib/state.cjs');
  const events = [
    ev('s-1', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-1', 2, 'session_ended', 10),
    ev('s-2', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-2', 2, 'session_ended', 10),
  ];
  const stats = sessionStats(events);
  assert.equal(stats.quick.n, 2, 'two quick sessions');
  assert.equal(stats.quick.median_active_min, null, 'no median below the floor');
  assert.equal(stats.quick.note, 'insufficient evidence', 'evidence-floor note');
});

test('sessionStats reports a median at three sessions', () => {
  const { sessionStats } = require('../bin/lib/state.cjs');
  // Each gap is kept to <= 15 minutes (the idle-exclusion boundary), so the sum of
  // gaps within a session equals its intended active minutes exactly.
  const events = [
    ev('s-1', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-1', 2, 'session_ended', 10), // one 10-minute gap = 10 active minutes
    ev('s-2', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-2', 2, 'test_run', 10),
    ev('s-2', 3, 'session_ended', 20), // two 10-minute gaps = 20 active minutes
    ev('s-3', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-3', 2, 'test_run', 15),
    ev('s-3', 3, 'session_ended', 30), // two 15-minute gaps = 30 active minutes
  ];
  const stats = sessionStats(events);
  assert.equal(stats.quick.n, 3, 'three quick sessions');
  assert.equal(stats.quick.median_active_min, 20, 'odd-n median is the middle value');
  assert.equal(stats.quick.note, null, 'no note once the floor is met');
});

test('sessionStats averages the two middle values at an even n', () => {
  const { sessionStats } = require('../bin/lib/state.cjs');
  // Same idle-safe gap construction as the odd-n test above, plus a fourth session.
  const events = [
    ev('s-1', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-1', 2, 'session_ended', 10), // 10 active minutes
    ev('s-2', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-2', 2, 'test_run', 10),
    ev('s-2', 3, 'session_ended', 20), // 20 active minutes
    ev('s-3', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-3', 2, 'test_run', 15),
    ev('s-3', 3, 'session_ended', 30), // 30 active minutes
    ev('s-4', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-4', 2, 'test_run', 15),
    ev('s-4', 3, 'test_run', 30),
    ev('s-4', 4, 'session_ended', 40), // 15 + 15 + 10 = 40 active minutes
  ];
  const stats = sessionStats(events);
  assert.equal(stats.quick.n, 4, 'four quick sessions');
  assert.equal(stats.quick.median_active_min, 25, 'even-n median is the mean of the two middle values');
});

test('sessionStats classifies by the last quick-bearing mode event, and buckets fieldless sessions as unclassified', () => {
  const { sessionStats } = require('../bin/lib/state.cjs');
  const events = [
    // s-1: quick
    ev('s-1', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-1', 2, 'session_ended', 10),
    // s-2: full
    ev('s-2', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: false }),
    ev('s-2', 2, 'session_ended', 10),
    // s-3: no quick key at all on its mode_selected -> unclassified
    ev('s-3', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x' }),
    ev('s-3', 2, 'session_ended', 10),
    // s-4: starts quick, overridden to non-quick at a higher seq -> full (last-writer-wins)
    ev('s-4', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-4', 2, 'mode_overridden', 1, { mode: 'teach', from: 'attempt', quick: false }),
    ev('s-4', 3, 'session_ended', 10),
  ];
  const stats = sessionStats(events);
  assert.equal(stats.quick.n, 1, 'one quick session');
  assert.equal(stats.full.n, 2, 'two full sessions (s-2 and the overridden-out s-4)');
  assert.equal(stats.unclassified.n, 1, 'one unclassified session (no quick key at all)');
});

test('sessionStats on an empty log reports zero in every bucket', () => {
  const { sessionStats } = require('../bin/lib/state.cjs');
  const stats = sessionStats([]);
  assert.equal(stats.quick.n, 0, 'empty log: quick n');
  assert.equal(stats.full.n, 0, 'empty log: full n');
  assert.equal(stats.unclassified.n, 0, 'empty log: unclassified n');
  assert.equal(stats.quick.median_active_min, null, 'empty log: no quick median');
  assert.equal(stats.quick.note, 'insufficient evidence', 'empty log: evidence-floor note');
});

test('sessionStats output is pinned: a sixteenth event type changes no bucket and no median formula', () => {
  const { sessionStats } = require('../bin/lib/state.cjs');

  // Three quick sessions (clears the n=3 floor, real median) plus one full session
  // (stays below the floor, 'insufficient evidence'). s-1 carries a session_resumed
  // event mid-session that splits an otherwise-idle 20-minute gap into two 10-minute
  // gaps; its bucket membership is fixed by mode_selected's explicit quick:true key,
  // never by the presence of session_resumed.
  const withResumed = [
    ev('s-1', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-1', 2, 'session_resumed', 10),
    ev('s-1', 3, 'session_ended', 20), // 10 (0->10) + 10 (10->20) = 20 active minutes
    ev('s-2', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-2', 2, 'test_run', 10),
    ev('s-2', 3, 'session_ended', 20), // 20 active minutes
    ev('s-3', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: true }),
    ev('s-3', 2, 'test_run', 15),
    ev('s-3', 3, 'session_ended', 30), // 30 active minutes
    ev('s-4', 1, 'mode_selected', 0, { mode: 'attempt', evidence: 'x', quick: false }),
    ev('s-4', 2, 'session_ended', 10), // full, n=1, below the floor
  ];
  const stats = sessionStats(withResumed);
  assert.equal(stats.quick.n, 3, 'three quick sessions, session_resumed does not change bucket counts');
  assert.equal(stats.quick.median_active_min, 20, 'odd-n median of [20, 20, 30] is the middle value');
  assert.equal(stats.quick.note, null, 'no note once the floor is met');
  assert.equal(stats.full.n, 1, 'one full session, below the n=3 floor');
  assert.equal(stats.full.median_active_min, null, 'no median below the floor');
  assert.equal(stats.full.note, 'insufficient evidence', 'evidence-floor note unchanged');
  assert.equal(stats.idle_gap_minutes, 15, 'IDLE_GAP_MINUTES value is unchanged');
  assert.equal(
    stats.limitation,
    'Gaps longer than 15 minutes are excluded as idle, which also drops genuine long thinking.',
    'the published limitation string is unchanged'
  );

  // Same log, s-1's session_resumed event removed: the bucket (quick, by the same
  // mode_selected key) is identical, but s-1's lone remaining gap is 0->20, a
  // 20-minute jump over the 15-minute idle threshold, so it is dropped entirely —
  // s-1's active-minutes contribution falls from 20 to 0. sessionStats does not
  // switch on event type; this difference is purely the removed line changing the
  // gap sum, exactly as the plan's own reasoning predicts, and it never moves s-1
  // out of the quick bucket.
  const withoutResumed = withResumed.filter((e) => !(e.session === 's-1' && e.event === 'session_resumed'));
  const statsWithout = sessionStats(withoutResumed);
  assert.equal(statsWithout.quick.n, 3, 'removing session_resumed does not move s-1 out of quick');
  assert.equal(
    statsWithout.quick.median_active_min, 20,
    's-1 active minutes drops to 0 (20 is idle-dropped), giving [0, 20, 30] whose median is still 20'
  );
});

test('the quick flag round-trips from session checkpoint through session resume', () => {
  const dataRepo = tempDataRepo();
  katana(['init', 'session', '--ref', 'two-sum'], { dataRepo });

  const a = katana(['session', 'checkpoint', '--state', 'S3_MODE', '--problem', 'two-sum',
    '--quick', 'true'], { dataRepo });
  assert.equal(a.code, 0, `checkpoint --quick true exit code: ${a.stderr}`);
  const resumeA = katana(['session', 'resume'], { dataRepo });
  assert.equal(resumeA.json.quick, true, 'resume reports quick true after --quick true');

  const b = katana(['session', 'checkpoint', '--quick', 'false'], { dataRepo });
  assert.equal(b.code, 0, `checkpoint --quick false exit code: ${b.stderr}`);
  const resumeB = katana(['session', 'resume'], { dataRepo });
  assert.equal(resumeB.json.quick, false, 'resume reports quick false after --quick false');

  const c = katana(['session', 'checkpoint', '--state', 'S4_SCAFFOLD'], { dataRepo });
  assert.equal(c.code, 0, `checkpoint with no --quick exit code: ${c.stderr}`);
  const resumeC = katana(['session', 'resume'], { dataRepo });
  assert.equal(resumeC.json.quick, false, 'a checkpoint with no --quick flag leaves the value unchanged');
});

test('session checkpoint --quick rejects anything other than true or false', () => {
  const dataRepo = tempDataRepo();
  katana(['init', 'session', '--ref', 'two-sum'], { dataRepo });
  const r = katana(['session', 'checkpoint', '--state', 'S3_MODE', '--problem', 'two-sum',
    '--quick', 'maybe'], { dataRepo });
  assert.notEqual(r.code, 0, 'exit code');
  assert.match(r.stderr, /true or false/, 'stderr names the accepted values');
});

test('a quick field on mode_selected is appended verbatim, with no validator in the way', () => {
  const dataRepo = tempDataRepo();
  const a = katana(['state', 'append', '--type', 'mode_selected', '--problem', 'two-sum',
    '--json', '{"mode":"attempt","evidence":"x","quick":true}'], { dataRepo });
  assert.equal(a.code, 0, `append exit code: ${a.stderr}`);

  const r = katana(['state', 'read', '--session-stats'], { dataRepo });
  assert.equal(r.code, 0, `read --session-stats exit code: ${r.stderr}`);
  assert.equal(r.json.quick.n, 1, 'the appended session lands in the quick bucket');
  assert.equal(r.json.unclassified.n, 0, 'unclassified');
});
