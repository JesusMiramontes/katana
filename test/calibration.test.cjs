const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { katana, ROOT } = require('./helpers.cjs');
const calibration = require('../bin/lib/calibration.cjs');

// ─── No real spawns in this file, ever ─────────────────────────────────────
//
// The reviewer's judgement is the measurement, not an assertion: it needs a
// live model, costs money, and is nondeterministic, so it cannot be a test.
// Every run object in this file is a hand-built fixture (either passed
// straight to aggregateRuns() or written into a mkdtemp directory); no test
// here invokes the model CLI, and `scripts/calibrate.sh` is never sourced or
// executed. A future contributor must not "improve" these tests by making
// them real — doing so would turn a cost-incurring, nondeterministic call
// into a CI dependency, exactly what this split was designed to avoid.
//
// No test pins a particular agreement number on real data either: a test
// asserting "85% agreement" would quietly turn a finding into a requirement.
// Every assertion below is about the fold's MECHANICS on synthetic input.

function resultOf(verdict, correctness, complexity, idiomaticJava) {
  return {
    result:
      `Verdict: ${verdict}\n` +
      `- correctness: level ${correctness} - x\n` +
      `- complexity: level ${complexity} - y\n` +
      `- idiomatic Java: level ${idiomaticJava} - z`,
    is_error: false,
  };
}

// ─── parseVerdict ────────────────────────────────────────────────────────────

test('parseVerdict reads a markdown-bold verdict with a trailing parenthetical', () => {
  const r = calibration.parseVerdict(
    'Verdict: **PASS** (tests=6 > 0, no failures/errors)\n' +
    '- correctness: level 5 - a\n' +
    '- complexity: level 5 - b\n' +
    '- idiomatic Java: level 5 - c'
  );
  assert.equal(r.verdict, 'PASS');
});

test('parseVerdict reads "idiomatic Java" into the key idiomatic_java', () => {
  const r = calibration.parseVerdict(
    'Verdict: PASS\n' +
    '- correctness: level 5 - a\n' +
    '- complexity: level 5 - b\n' +
    '- idiomatic Java: level 3 - c'
  );
  assert.equal(r.dimensions.idiomatic_java, 3);
  assert.equal('idiomatic Java' in r.dimensions, false, 'no space-key leaks through');
});

test('parseVerdict reads a dimension line whose label is backtick-wrapped', () => {
  const r = calibration.parseVerdict(
    'Verdict: PASS\n' +
    '- `correctness`: level 5 - a\n' +
    '- `complexity`: level 4 - b\n' +
    '- `idiomatic Java`: level 1 - c'
  );
  assert.equal(r.dimensions.correctness, 5);
  assert.equal(r.dimensions.complexity, 4);
  assert.equal(r.dimensions.idiomatic_java, 1);
});

test('parseVerdict reads a dimension line whose label and level are both inside one bold span', () => {
  const r = calibration.parseVerdict(
    'Verdict: PASS\n' +
    '- **correctness: level 5** - a\n' +
    '- **complexity: level 4** - b\n' +
    '- **idiomatic Java: level 3** - c'
  );
  assert.equal(r.dimensions.correctness, 5);
  assert.equal(r.dimensions.complexity, 4);
  assert.equal(r.dimensions.idiomatic_java, 3);
});

test('parseVerdict reads a dimension line with no "- " prefix', () => {
  const r = calibration.parseVerdict(
    'Verdict: PASS\n' +
    'correctness: level 2 - a\n' +
    'complexity: level 4 - b\n' +
    'idiomatic Java: level 1 - c'
  );
  assert.equal(r.dimensions.correctness, 2);
  assert.equal(r.dimensions.complexity, 4);
  assert.equal(r.dimensions.idiomatic_java, 1);
});

test('parseVerdict reads NOT-VERIFIED as a single token, not as VERIFIED', () => {
  const r = calibration.parseVerdict(
    'Verdict: **NOT-VERIFIED**\n' +
    '- correctness: level 2 - a\n' +
    '- complexity: level 1 - b\n' +
    '- idiomatic Java: level 2 - c'
  );
  assert.equal(r.verdict, 'NOT-VERIFIED');
});

test('parseVerdict throws a named error when one of the three dimensions is absent, naming the identifier it was given', () => {
  assert.throws(
    () => calibration.parseVerdict('Verdict: PASS\n- correctness: level 5 - x', 'off-by-one#2'),
    /off-by-one#2/,
    'error message carries the identifier'
  );
  assert.throws(
    () => calibration.parseVerdict('Verdict: PASS\n- correctness: level 5 - x', 'off-by-one#2'),
    /complexity/,
    'error message names the missing dimension'
  );
});

test('parseVerdict throws when the verdict line is absent entirely', () => {
  assert.throws(
    () => calibration.parseVerdict(
      '- correctness: level 5 - a\n- complexity: level 5 - b\n- idiomatic Java: level 5 - c'
    ),
    /no verdict line found/
  );
});

// ─── aggregateRuns: agreement ───────────────────────────────────────────────

test('aggregateRuns reports 5-of-5 agreement when five runs return identical verdicts and levels', () => {
  const run = resultOf('PASS', 5, 5, 5);
  const runs = { optimal: [run, run, run, run, run] };
  const expectations = { optimal: { verdict: 'PASS', dimensions: { correctness: 5, complexity: 5, idiomatic_java: 5 }, tolerance: 1 } };

  const { agreement } = calibration.aggregateRuns({ runs, expectations });
  const c = agreement.cases.optimal;
  assert.equal(c.verdict.modal_count, 5);
  assert.equal(c.verdict.n, 5);
  assert.deepEqual(c.verdict.distinct_values, ['PASS']);
  assert.equal(c.dimensions.correctness.modal_count, 5);
  assert.deepEqual(c.dimensions.correctness.distinct_values, [5]);
});

test('aggregateRuns reports the split and distinct values when one of five runs differs on one dimension', () => {
  const same = resultOf('PASS', 5, 5, 5);
  const different = resultOf('PASS', 4, 5, 5);
  const runs = { optimal: [same, same, same, same, different] };
  const expectations = { optimal: { verdict: 'PASS', dimensions: { correctness: 5, complexity: 5, idiomatic_java: 5 }, tolerance: 1 } };

  const { agreement } = calibration.aggregateRuns({ runs, expectations });
  const correctness = agreement.cases.optimal.dimensions.correctness;
  assert.equal(correctness.modal, 5);
  assert.equal(correctness.modal_count, 4, 'four of five returned the modal value');
  assert.deepEqual(correctness.distinct_values.slice().sort(), [4, 5]);
  // The dimension that did NOT differ still shows full agreement.
  assert.equal(agreement.cases.optimal.dimensions.complexity.modal_count, 5);
});

test('aggregateRuns counts an is_error:true run in the denominator with a reason, and n/failed prevent reading 5-of-5-usable as 5-of-5-total', () => {
  const same = resultOf('PASS', 5, 5, 5);
  const failedRun = { is_error: true, subtype: 'process-exit-1' };
  const runs = { optimal: [same, same, same, failedRun, failedRun] };
  const expectations = { optimal: { verdict: 'PASS', dimensions: { correctness: 5, complexity: 5, idiomatic_java: 5 }, tolerance: 1 } };

  const { agreement } = calibration.aggregateRuns({ runs, expectations });
  const c = agreement.cases.optimal;
  assert.equal(c.n, 5, 'total run count, including failures');
  assert.equal(c.failed, 2, 'both is_error runs counted as failed');
  assert.equal(c.failures.length, 2);
  assert.ok(c.failures.every((f) => typeof f.reason === 'string' && f.reason.length > 0));
  assert.equal(c.verdict.n, 3, 'only the three usable runs are folded into the modal count');
  assert.equal(c.verdict.modal_count, 3, '3-of-5-usable, never read as 5-of-5');
});

test('aggregateRuns counts an unparseable result as a failure too, with a reason naming what was missing', () => {
  const good = resultOf('PASS', 5, 5, 5);
  const unparseable = { result: 'Verdict: PASS\n- correctness: level 5 - x', is_error: false }; // missing two dimensions
  const runs = { optimal: [good, good, good, good, unparseable] };
  const expectations = { optimal: { verdict: 'PASS', dimensions: { correctness: 5, complexity: 5, idiomatic_java: 5 }, tolerance: 1 } };

  const { agreement } = calibration.aggregateRuns({ runs, expectations });
  const c = agreement.cases.optimal;
  assert.equal(c.failed, 1, 'the unparseable run counts as a failure, never a silent drop');
  assert.match(c.failures[0].reason, /missing dimension/);
});

// ─── aggregateRuns: accuracy ────────────────────────────────────────────────

test('aggregateRuns reports agreement and accuracy under separate keys with separate n values', () => {
  const run = resultOf('PASS', 5, 5, 5);
  const failedRun = { is_error: true, subtype: 'x' };
  const runs = { optimal: [run, run, run, run, failedRun] };
  const expectations = { optimal: { verdict: 'PASS', dimensions: { correctness: 5, complexity: 5, idiomatic_java: 5 }, tolerance: 1 } };

  const { agreement, accuracy } = calibration.aggregateRuns({ runs, expectations });
  assert.ok(agreement, 'agreement key present');
  assert.ok(accuracy, 'accuracy key present');
  assert.notEqual(agreement, accuracy, 'two distinct objects, never one shared structure');
  assert.equal(agreement.cases.optimal.n, 5);
  assert.equal(accuracy.cases.optimal.n, 5);
  // The two keys carry the SAME n (both describe the same 5 runs) but are
  // reported separately because they measure different things.
  assert.equal(agreement.cases.optimal.failed, accuracy.cases.optimal.failed);
});

test('aggregateRuns marks a level one off the expectation as within tolerance but not exactly equal', () => {
  const run = resultOf('PASS', 4, 5, 5); // correctness is 4, expectation is 5, tolerance 1
  const runs = { optimal: [run, run, run, run, run] };
  const expectations = { optimal: { verdict: 'PASS', dimensions: { correctness: 5, complexity: 5, idiomatic_java: 5 }, tolerance: 1 } };

  const { accuracy } = calibration.aggregateRuns({ runs, expectations });
  const correctness = accuracy.cases.optimal.dimensions.correctness;
  assert.equal(correctness.within_tolerance, true);
  assert.equal(correctness.exactly_equal, false);
});

test('aggregateRuns handles an expectation whose verdict is FAIL and one whose verdict is NOT-VERIFIED', () => {
  const failRun = resultOf('FAIL', 2, 5, 4);
  const notVerifiedRun = resultOf('NOT-VERIFIED', 2, 1, 2);

  const runs = {
    'off-by-one': [failRun, failRun, failRun, failRun, failRun],
    timeout: [notVerifiedRun, notVerifiedRun, notVerifiedRun, notVerifiedRun, notVerifiedRun],
  };
  const expectations = {
    'off-by-one': { verdict: 'FAIL', dimensions: { correctness: 2, complexity: 5, idiomatic_java: 4 }, tolerance: 1 },
    timeout: { verdict: 'NOT-VERIFIED', dimensions: { correctness: 2, complexity: 1, idiomatic_java: 2 }, tolerance: 1 },
  };

  const { accuracy } = calibration.aggregateRuns({ runs, expectations });
  assert.equal(accuracy.cases['off-by-one'].verdict.matches, true);
  assert.equal(accuracy.cases['off-by-one'].verdict.expected, 'FAIL');
  assert.equal(accuracy.cases.timeout.verdict.matches, true);
  assert.equal(accuracy.cases.timeout.verdict.expected, 'NOT-VERIFIED');
});

// ─── renderAccuracyHeadline ──────────────────────────────────────────────────

test('renderAccuracyHeadline reports full agreement, full accuracy, and all dimension counts for a single fully-agreeing case', () => {
  const run = resultOf('PASS', 5, 5, 5);
  const runs = { optimal: [run, run, run, run, run] };
  const expectations = { optimal: { verdict: 'PASS', dimensions: { correctness: 5, complexity: 5, idiomatic_java: 5 }, tolerance: 1 } };

  const { agreement, accuracy } = calibration.aggregateRuns({ runs, expectations });
  const headline = calibration.renderAccuracyHeadline(agreement, accuracy);

  assert.match(headline, /verdict agreement 1\/1 cases at 5\/5/);
  assert.match(headline, /verdict accuracy 1\/1 cases matching/);
  assert.match(headline, /correctness 1\/1/);
  assert.match(headline, /complexity 1\/1/);
  assert.match(headline, /idiomatic_java 1\/1/);
});

test('renderAccuracyHeadline counts "verdict agreement" as full per-case consensus, not majority', () => {
  const same = resultOf('PASS', 5, 5, 5);
  const different = resultOf('FAIL', 5, 5, 5); // verdict itself differs; dimensions do not
  const runs = { optimal: [same, same, same, same, different] };
  const expectations = { optimal: { verdict: 'PASS', dimensions: { correctness: 5, complexity: 5, idiomatic_java: 5 }, tolerance: 1 } };

  const { agreement, accuracy } = calibration.aggregateRuns({ runs, expectations });
  const headline = calibration.renderAccuracyHeadline(agreement, accuracy);

  assert.match(headline, /verdict agreement 0\/1 cases at/, '4\\/5 is not full agreement, so the case does not count toward the numerator');
  // Dimension-level exact/tolerance counts are still correctly reported for
  // this case even though verdict agreement itself is 0/1.
  assert.match(headline, /complexity 1\/1/);
  assert.match(headline, /idiomatic_java 1\/1/);
});

// ─── regression: 08-UAT.md test 5 ───────────────────────────────────────────

test('regression (08-UAT.md test 5): a live --write against the real CALIBRATION.md preserves the Headline numbers paragraph with matching numbers', () => {
  const calibrationPath = path.join(
    ROOT, 'katana', 'fixtures', 'rubric-calibration', 'CALIBRATION.md'
  );
  const before = fs.readFileSync(calibrationPath, 'utf-8');

  try {
    const r = katana(['calibration', 'aggregate', '--write']);
    assert.equal(r.code, 0, `exit code: ${r.stderr}`);

    const after = fs.readFileSync(calibrationPath, 'utf-8');
    assert.match(after, /Headline numbers, with denominators/, 'the paragraph survived the write');
    assert.match(after, /correctness 7\/8/, 'exact-match correctness count matches the pre-fix hand-written number');
    assert.match(after, /complexity 6\/8/, 'exact-match complexity count matches the pre-fix hand-written number');
    assert.match(after, /idiomatic_java 2\/8/, 'exact-match idiomatic_java count matches the pre-fix hand-written number');
  } finally {
    fs.writeFileSync(calibrationPath, before);
  }
});

// ─── CLI: dispatcher wiring + single output() + no unwanted write ──────────

test('CLI: calibration aggregate reaches the fold, is reachable via the dispatcher, and without --write leaves CALIBRATION.md byte-identical', () => {
  const calibrationPath = path.join(
    ROOT, 'katana', 'fixtures', 'rubric-calibration', 'CALIBRATION.md'
  );
  const before = fs.readFileSync(calibrationPath, 'utf-8');

  const r = katana(['calibration', 'aggregate']);
  assert.equal(r.code, 0, `exit code: ${r.stderr}`);
  assert.ok(r.json, 'stdout parsed as JSON');
  assert.ok('agreement' in r.json, 'agreement key present in CLI output');
  assert.ok('accuracy' in r.json, 'accuracy key present in CLI output');

  const after = fs.readFileSync(calibrationPath, 'utf-8');
  assert.equal(after, before, 'CALIBRATION.md is byte-identical before and after a read-only aggregate call');
});

test('CLI: an unknown verb under calibration exits non-zero', () => {
  const r = katana(['calibration', 'nope']);
  assert.notEqual(r.code, 0);
});

// ─── upsertSection: upsert-by-heading, never a whole-file overwrite ────────

test('upsertSection appends a new heading at EOF when it does not exist yet', () => {
  const before = '# Title\n\nSome prose.\n';
  const after = calibration.upsertSection(before, 'New Section', 'body text');
  assert.match(after, /## New Section/);
  assert.match(after, /body text/);
  assert.match(after, /Some prose\./, 'existing content untouched');
});

test('upsertSection replaces only the named section on a second call, never duplicating the heading', () => {
  const before = '# Title\n\n## Keep\n\nkeep me\n\n## Target\n\nold body\n\n## After\n\nafter me\n';
  const once = calibration.upsertSection(before, 'Target', 'new body');
  const twice = calibration.upsertSection(once, 'Target', 'newer body');

  const headingCount = (twice.match(/## Target/g) || []).length;
  assert.equal(headingCount, 1, 'heading never duplicates across repeated upserts');
  assert.match(twice, /newer body/);
  assert.equal(/old body/.test(twice), false, 'stale body removed');
  assert.match(twice, /keep me/, 'section before the target is untouched');
  assert.match(twice, /after me/, 'section after the target is untouched');
});

// ─── The shipped reviewer model must be the calibrated reviewer model ──────
//
// The published tables in docs/EVALS.md measure whatever model
// scripts/calibrate.sh spawned. If the shipped agent definition does not name
// that same model, the strongest artifact in the repository measures a
// configuration the tool does not ship.
//
// DESIGN CONSTRAINT, deliberate: the primary assertion compares two strings
// that both live in THIS repository — the `model:` value in the agent's
// frontmatter and the `--model` value in the driver. It does NOT map the alias
// `sonnet` onto the `canonical_model: claude-sonnet-5` recorded in the saved
// run files. That mapping is resolved by the Claude Code CLI at spawn time and
// this repository cannot verify it; asserting it would certify a claim we
// cannot check, and would keep passing while the published tables went stale.

const REVIEWER_AGENT_PATH = path.join(ROOT, '.claude', 'agents', 'katana-code-reviewer.md');
const CALIBRATE_SH_PATH = path.join(ROOT, 'scripts', 'calibrate.sh');

function frontmatterValue(filePath, key) {
  const src = fs.readFileSync(filePath, 'utf-8');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(src);
  assert.ok(m, `${path.basename(filePath)} opens with a YAML frontmatter block`);
  const line = m[1]
    .split(/\r?\n/)
    .find((l) => new RegExp(`^${key}:\\s`).test(l));
  assert.ok(line, `${path.basename(filePath)} frontmatter declares \`${key}:\``);
  return line.slice(key.length + 1).trim().replace(/^["']|["']$/g, '');
}

function driverModels() {
  const src = fs.readFileSync(CALIBRATE_SH_PATH, 'utf-8');
  return [...src.matchAll(/--model\s+([A-Za-z0-9._-]+)/g)].map((m) => m[1]);
}

test('every --model occurrence in the calibration driver names the same model', () => {
  const models = driverModels();
  assert.ok(models.length >= 2, `expected the preflight and the matrix spawn, found ${models.length}`);
  const unique = [...new Set(models)];
  assert.deepEqual(
    unique,
    [unique[0]],
    `calibrate.sh passes more than one model (${models.join(', ')}) — the preflight and the ` +
    'matrix spawn have drifted apart, so the matrix no longer measures what the preflight checked'
  );
});

test('the shipped blind reviewer agent names the model the calibration driver ran', () => {
  const shipped = frontmatterValue(REVIEWER_AGENT_PATH, 'model');
  const calibrated = driverModels()[0];
  assert.equal(
    shipped,
    calibrated,
    `.claude/agents/katana-code-reviewer.md ships \`model: ${shipped}\` but ` +
    `scripts/calibrate.sh calibrated \`--model ${calibrated}\`. Edit both together, or ` +
    're-run the matrix and republish docs/EVALS.md — the published tables describe the ' +
    'calibrated model, not the shipped one, until these agree.'
  );
});

test('the saved run files are internally consistent about the model they recorded', () => {
  // Internal consistency ONLY. This asserts the forty committed run files agree
  // with each other, so the published tables are not folded from a mixed-model
  // matrix. It deliberately asserts NOTHING about how the alias above resolves
  // to this canonical identifier.
  const runsDir = path.join(ROOT, 'katana', 'fixtures', 'rubric-calibration', 'runs');
  const files = fs
    .readdirSync(runsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) =>
      fs
        .readdirSync(path.join(runsDir, d.name))
        .filter((f) => /^run-\d+\.json$/.test(f))
        .map((f) => path.join(runsDir, d.name, f))
    );
  assert.ok(files.length > 0, 'at least one saved run file exists');

  const seen = new Map();
  for (const f of files) {
    const model = JSON.parse(fs.readFileSync(f, 'utf-8')).canonical_model;
    if (!seen.has(model)) seen.set(model, []);
    seen.get(model).push(path.relative(ROOT, f));
  }
  assert.equal(
    seen.size,
    1,
    'saved run files record more than one canonical_model: ' +
    [...seen.entries()].map(([m, fl]) => `${m} (${fl.length} files, e.g. ${fl[0]})`).join('; ')
  );
});
