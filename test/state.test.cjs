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

test('a data repo that is not a git repo is refused', () => {
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-nogit-'));
  const r = katana(['state', 'append', '--type', 'session_started'], { dataRepo: dir });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /not a git repository/);
});
