const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { katana, tempDataRepo } = require('./helpers.cjs');

// Flow mechanics shared by review mode and follow-ups: the flow lives in current.json,
// follow-up events are stamped by the CLI, and every historical reader drops them.

function writeCurrent(dataRepo, cur) {
  const dir = path.join(dataRepo, 'state', 'session');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify({
    session: 's-20261216-0100', started: new Date(Date.now() - 60000).toISOString(),
    attempt_no: 1, hint_ceiling: 1, rung_raised_at: new Date(Date.now() - 60000).toISOString(),
    completed_steps: [], files: {}, ...cur,
  }, null, 2));
}

function events(dataRepo) {
  const p = path.join(dataRepo, 'state', 'events.jsonl');
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function append(dataRepo, type, problem, json, extra = []) {
  const args = ['state', 'append', '--type', type];
  if (problem) args.push('--problem', problem, '--patterns', 'arrays-hashing');
  if (json) args.push('--json', JSON.stringify(json));
  return katana([...args, ...extra], { dataRepo });
}

test('follow-up events on the follow-up problem are stamped flow+variant', () => {
  const dataRepo = tempDataRepo();
  writeCurrent(dataRepo, { flow: 'followup', problem: 'two-sum', variant: 'two-sum--no-hashmap' });
  append(dataRepo, 'hint_used', 'two-sum', { rung: 2, requested: true });
  append(dataRepo, 'test_run', 'two-sum', { verdict: 'PASS', tests: 3, failures: 0, errors: 0, skipped: 0 });
  const ev = events(dataRepo);
  assert.equal(ev.length, 2);
  for (const e of ev) {
    assert.equal(e.flow, 'followup');
    assert.equal(e.variant, 'two-sum--no-hashmap');
  }
});

test('a quiz or another problem during a follow-up is never stamped', () => {
  const dataRepo = tempDataRepo();
  writeCurrent(dataRepo, { flow: 'followup', problem: 'two-sum', variant: 'two-sum--no-hashmap' });
  append(dataRepo, 'quiz_graded', 'two-sum', { asked: 2, correct: 2 });
  append(dataRepo, 'problem_selected', 'valid-anagram', { ref: 'x', source: 'interview' });
  for (const e of events(dataRepo)) assert.equal(e.flow, undefined, JSON.stringify(e));
});

test('--standalone ignores current.json: own session id, no stamp', () => {
  const dataRepo = tempDataRepo();
  writeCurrent(dataRepo, { flow: 'followup', problem: 'two-sum', variant: 'two-sum--no-hashmap' });
  const r = append(dataRepo, 'test_run', 'two-sum', { verdict: 'PASS' }, ['--standalone']);
  assert.equal(r.code, 0, r.stderr);
  const [e] = events(dataRepo);
  assert.equal(e.flow, undefined);
  assert.notEqual(e.session, 's-20261216-0100');
});

test('flow and variant cannot be smuggled in through --json', () => {
  const dataRepo = tempDataRepo();
  for (const k of ['flow', 'variant']) {
    const r = append(dataRepo, 'test_run', 'two-sum', { [k]: 'x' });
    assert.notEqual(r.code, 0, k);
  }
});

test('mastery is identical with and without follow-up events', () => {
  const base = tempDataRepo();
  const withF = tempDataRepo();
  for (const repo of [base, withF]) {
    append(repo, 'attempt_finished', 'two-sum', { outcome: 'solved_with_hints', max_hint_depth: 2, duration_sec: 600 });
    append(repo, 'review_recorded', 'two-sum', { verdict: 'PASS', dimensions: { correctness: 4, complexity: 4, idiomatic_java: 3 } });
  }
  writeCurrent(withF, { flow: 'followup', problem: 'two-sum', variant: 'two-sum--no-sort' });
  append(withF, 'hint_used', 'two-sum', { rung: 5, requested: true });
  append(withF, 'test_run', 'two-sum', { verdict: 'FAIL' });
  append(withF, 'review_recorded', 'two-sum', { verdict: 'FAIL', dimensions: { correctness: 1, complexity: 1, idiomatic_java: 1 } });
  append(withF, 'followup_finished', 'two-sum', { followup_id: 'no-sort', outcome: 'revealed' });

  const strip = (m) => { const c = JSON.parse(JSON.stringify(m)); delete c.generated_at; delete c.events_consumed; delete c.events_sha; return c; };
  katana(['state', 'recompute'], { dataRepo: base });
  katana(['state', 'recompute'], { dataRepo: withF });
  const a = JSON.parse(fs.readFileSync(path.join(base, 'state', 'mastery.json'), 'utf8'));
  const b = JSON.parse(fs.readFileSync(path.join(withF, 'state', 'mastery.json'), 'utf8'));
  // Timestamps differ between the two repos; compare everything that is not a time.
  const noTimes = (o) => JSON.parse(JSON.stringify(strip(o), (k, v) => (/(_at|_touched|_attempt|ts)$/.test(k) ? undefined : v)));
  assert.deepEqual(noTimes(b), noTimes(a));

  const p = katana(['state', 'read', '--problem', 'two-sum'], { dataRepo: withF });
  assert.equal(p.json.min_hint_depth ?? null, null, 'a follow-up hint never counts as a hint on the problem');
});

test('review start mints current.json with flow set, appends session_started, and is idempotent', () => {
  const dataRepo = tempDataRepo();
  append(dataRepo, 'attempt_finished', 'two-sum', { outcome: 'solved_unaided', max_hint_depth: 0, duration_sec: 300 });
  const r1 = katana(['review', 'start', '--slug', 'two-sum'], { dataRepo });
  assert.equal(r1.code, 0, r1.stderr);
  assert.equal(r1.json.started, true);
  const cur = JSON.parse(fs.readFileSync(path.join(dataRepo, 'state', 'session', 'current.json'), 'utf8'));
  assert.equal(cur.flow, 'review');
  assert.equal(cur.problem, 'two-sum');
  const started = events(dataRepo).filter((e) => e.event === 'session_started');
  assert.equal(started.length, 1);
  assert.equal(started[0].session, cur.session);

  const r2 = katana(['review', 'start', '--slug', 'two-sum'], { dataRepo });
  assert.equal(r2.json.resumed, true);
  assert.equal(events(dataRepo).filter((e) => e.event === 'session_started').length, 1);

  const other = katana(['review', 'start', '--slug', 'valid-anagram'], { dataRepo });
  assert.notEqual(other.code, 0);
  assert.match(other.stderr, /review run for two-sum/);
});

test('review start refuses a problem that was never solved', () => {
  const r = katana(['review', 'start', '--slug', 'two-sum'], { dataRepo: tempDataRepo() });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /no completed attempt/);
});

test('resume brief and CONTINUE-HERE carry the flow; a flow run cannot be re-pointed', () => {
  const dataRepo = tempDataRepo();
  writeCurrent(dataRepo, { flow: 'review', problem: 'two-sum', state: 'S5_ATTEMPT', review_of: 'practice/archive/two-sum/x.java.txt' });
  const r = katana(['session', 'resume'], { dataRepo });
  assert.equal(r.json.flow, 'review');
  assert.equal(r.json.review_of, 'practice/archive/two-sum/x.java.txt');
  assert.match(r.json.announce, /REVIEW/);

  const c = katana(['session', 'checkpoint', '--state', 'S6_HINT'], { dataRepo });
  assert.equal(c.code, 0, c.stderr);
  const md = fs.readFileSync(path.join(dataRepo, 'state', 'session', 'CONTINUE-HERE.md'), 'utf8');
  assert.match(md, /flow: review/);

  const bad = katana(['session', 'checkpoint', '--problem', 'valid-anagram'], { dataRepo });
  assert.notEqual(bad.code, 0);
});

test('S11R_COMPARE sits between S10_RECALL and S12_RECORD under the forward-only guard', () => {
  const dataRepo = tempDataRepo();
  writeCurrent(dataRepo, { flow: 'review', problem: 'two-sum', state: 'S10_RECALL' });
  const steps = ['S11R_COMPARE', 'S12_RECORD'];
  for (const s of steps) {
    const r = katana(['session', 'checkpoint', '--state', s], { dataRepo });
    assert.equal(r.json.state, s);
  }
  const back = katana(['session', 'checkpoint', '--state', 'S11R_COMPARE'], { dataRepo });
  assert.equal(back.json.state, 'S12_RECORD');
});

test('newly recording `scaffolded` restarts the hint-evidence window, once', () => {
  const dataRepo = tempDataRepo();
  const old = '2026-01-01T00:00:00.000Z';
  writeCurrent(dataRepo, { problem: 'two-sum', state: 'S3_MODE', rung_raised_at: old });
  katana(['session', 'checkpoint', '--state', 'S4_SCAFFOLD', '--completed', 'scaffolded'], { dataRepo });
  const p = path.join(dataRepo, 'state', 'session', 'current.json');
  const first = JSON.parse(fs.readFileSync(p, 'utf8')).rung_raised_at;
  assert.notEqual(first, old);
  katana(['session', 'checkpoint', '--completed', 'scaffolded'], { dataRepo });
  assert.equal(JSON.parse(fs.readFileSync(p, 'utf8')).rung_raised_at, first, 'a repeated token does not move it again');
});

test('hint show in a follow-up sees only its own variant; a normal session ignores follow-ups', () => {
  const dataRepo = tempDataRepo();
  append(dataRepo, 'hint_used', 'two-sum', { rung: 3, requested: true });
  writeCurrent(dataRepo, { flow: 'followup', problem: 'two-sum', variant: 'two-sum--no-sort' });
  append(dataRepo, 'hint_used', 'two-sum', { rung: 2, requested: true });
  const f = katana(['hint', 'show', '--problem', 'two-sum'], { dataRepo });
  assert.deepEqual(f.json.rungs_used, [2]);
  writeCurrent(dataRepo, { problem: 'two-sum' });
  const n = katana(['hint', 'show', '--problem', 'two-sum'], { dataRepo });
  assert.deepEqual(n.json.rungs_used, [3]);
});

test('scaffold test-authoring status counts placeholders and spots the differential test', () => {
  const { testAuthoringStatus } = require('../bin/lib/scaffold.cjs');
  const os = require('os');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'k-')), 'T.java');
  fs.writeFileSync(f, 'fail("TODO: assert - a");\nfail("TODO: assert - b");\n');
  assert.deepEqual(testAuthoringStatus(f), { placeholders_remaining: 2, has_differential: false });
  fs.writeFileSync(f, 'void differential_random_200_cases() {}');
  assert.deepEqual(testAuthoringStatus(f), { placeholders_remaining: 0, has_differential: true });
});

test('repair-frontmatter inserts last_review after a review, leaving every other byte alone', () => {
  const dataRepo = tempDataRepo();
  const noteDir = path.join(dataRepo, 'knowledge', 'problems');
  fs.mkdirSync(noteDir, { recursive: true });
  const note = ['---', 'problem: two-sum', 'attempt: 1', 'outcome: solved_with_hints', 'max_hint_depth: 2',
    'verdict: PASS', '---', '', '# Two Sum', '', 'body stays'].join('\n');
  fs.writeFileSync(path.join(noteDir, 'two-sum.md'), note);
  append(dataRepo, 'attempt_finished', 'two-sum', { outcome: 'solved_with_hints', max_hint_depth: 2 });
  append(dataRepo, 'test_run', 'two-sum', { verdict: 'PASS' });
  katana(['repair-frontmatter', '--problem', 'two-sum'], { dataRepo });
  assert.equal(fs.readFileSync(path.join(noteDir, 'two-sum.md'), 'utf8'), note, 'no review yet: unchanged');

  katana(['state', 'append', '--type', 'review_compared', '--problem', 'two-sum', '--json', '{"winner":"new","kept":"new"}'], { dataRepo });
  katana(['repair-frontmatter', '--problem', 'two-sum'], { dataRepo });
  const after = fs.readFileSync(path.join(noteDir, 'two-sum.md'), 'utf8');
  assert.match(after, /\nlast_review: \d{4}-\d{2}-\d{2}, new solution better\n---\n/);
  assert.equal(after.replace(/last_review: .*\n/, ''), note);
});

test('session.md routes a follow-up away and owns the review deltas', () => {
  const md = fs.readFileSync(path.join(__dirname, '..', 'katana', 'workflows', 'session.md'), 'utf8');
  assert.match(md, /<step name="S11R_COMPARE">/);
  assert.match(md, /review prepare --slug <slug>/);
  assert.match(md, /`followup` — not this workflow/);
  assert.match(md, /--completed attempt_finished/);
  const review = fs.readFileSync(path.join(__dirname, '..', 'katana', 'workflows', 'review.md'), 'utf8');
  assert.match(review, /starting at `S1_SELECT`/);
});
