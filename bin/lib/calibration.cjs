/**
 * Calibration — the deterministic half of the rubric-calibration harness.
 *
 * Everything in this module is plain Node: a model must never be in the
 * measurement loop, or the instrument becomes the thing being measured. The
 * real spawns live in scripts/calibrate.sh, outside bin/ on purpose; this
 * module only reads what that script saved under
 * katana/fixtures/rubric-calibration/runs/<case>/run-<N>.json and folds it
 * into agreement and accuracy tables.
 *
 * `parseVerdict` is a strict prose parser: a missing verdict or a missing
 * dimension is a hard, named error, never a silent default. A dropped or
 * defaulted run would bias the agreement rate upward exactly when the
 * reviewer's output is the hardest to parse (truncation against the
 * agent's own 25-line cap), which is precisely when dropping it would do
 * the most damage to the measurement.
 *
 * `aggregateRuns` keeps two measurements separate, each with its own `n`
 * and `failed` count:
 *   - agreement: did five independent runs of the SAME case return the
 *     same verdict and the same level per dimension?
 *   - accuracy: does the modal returned verdict/level match the case's own
 *     expected.json, within its tolerance?
 * These are different claims (reproducibility vs correctness-against-a-
 * written-expectation) and the document that publishes them has to say so,
 * which means this module must never conflate them into one number.
 */

const fs = require('fs');
const path = require('path');
const core = require('./core.cjs');
const paths = require('./paths.cjs');

const DIMENSIONS = ['correctness', 'complexity', 'idiomatic_java'];

// ─── parseVerdict ───────────────────────────────────────────────────────────

/**
 * Parse one reviewer's prose `result` text into { verdict, dimensions }.
 * `identifier` is included in any thrown error so a caller iterating over
 * many saved run files can name which one broke, without this function
 * itself knowing about files or runs.
 */
function parseVerdict(resultText, identifier = '<result>') {
  const text = String(resultText);
  const lines = text.split('\n');

  // Verdict: the line containing "Verdict", tolerating markdown bold and a
  // trailing parenthetical. Match the token itself, not just presence of
  // the word "Verdict", so a stray earlier mention doesn't short-circuit.
  let verdict = null;
  for (const line of lines) {
    if (!/Verdict/i.test(line)) continue;
    const m = /\b(PASS|FAIL|NOT-VERIFIED)\b/.exec(line);
    if (m) {
      verdict = m[1];
      break;
    }
  }
  if (verdict === null) {
    throw new Error(`parseVerdict(${identifier}): no verdict line found (expected a line containing "Verdict" and one of PASS/FAIL/NOT-VERIFIED)`);
  }

  // Dimensions: per line, tolerate an optional "- " prefix, match the label
  // case-insensitively, extract the level with /level\s+([1-5])/. The
  // persisted key for the Java dimension is idiomatic_java (snake_case);
  // the prose label is "idiomatic Java" (space, capital J).
  //
  // Markdown emphasis around the label or the level varies run to run
  // against real spawns (plain text, `backticked`, **bold**, or **bold
  // wrapping the whole "label: level N" span**) — none of that changes
  // what was reported, so the backtick/asterisk characters are stripped
  // before matching rather than before being measured. Stripping is
  // confined to this local match target; nothing else about the line
  // (or the verdict line above, which already tolerates emphasis via its
  // word-boundary match) is altered.
  const dimensions = {};
  const labelPattern = /^-?\s*(correctness|complexity|idiomatic\s+java)\s*:/i;
  for (const rawLine of lines) {
    const line = rawLine.trim().replace(/[`*]/g, '');
    const m = labelPattern.exec(line);
    if (!m) continue;
    const label = m[1].toLowerCase().replace(/\s+/, '_'); // "idiomatic java" -> "idiomatic_java"
    const levelMatch = /level\s+([1-5])/i.exec(line);
    if (!levelMatch) continue; // label present but no parseable level — treated as absent below
    dimensions[label] = Number(levelMatch[1]);
  }

  const missing = DIMENSIONS.filter((d) => dimensions[d] === undefined);
  if (missing.length > 0) {
    throw new Error(`parseVerdict(${identifier}): missing dimension(s) ${missing.join(', ')} in result text`);
  }

  return {
    verdict,
    dimensions: {
      correctness: dimensions.correctness,
      complexity: dimensions.complexity,
      idiomatic_java: dimensions.idiomatic_java,
    },
  };
}

// ─── aggregateRuns ──────────────────────────────────────────────────────────

/**
 * Modal value plus the full distinct-value accounting over a list of
 * values (strings or numbers). `n` here is the number of USABLE values
 * folded (never the raw run count) — a caller reporting agreement must
 * combine this with its own failed-run count to avoid implying agreement
 * across runs that never produced usable evidence.
 */
function modalInfo(values) {
  const counts = {};
  for (const v of values) {
    const key = String(v);
    counts[key] = (counts[key] || 0) + 1;
  }
  let modalKey = null;
  let modalCount = 0;
  for (const [key, count] of Object.entries(counts)) {
    if (count > modalCount) {
      modalCount = count;
      modalKey = key;
    }
  }
  const coerce = (k) => (k === null ? null : (/^-?\d+$/.test(k) ? Number(k) : k));
  return {
    n: values.length,
    modal: coerce(modalKey),
    modal_count: modalCount,
    distinct_values: Object.keys(counts).map(coerce),
  };
}

/**
 * runs: { [caseName]: Array<savedRunFileObject> } — the parsed contents of
 * every run-<N>.json under one case directory, in the shape
 * scripts/calibrate.sh writes (at minimum `result` and `is_error`).
 *
 * expectations: { [caseName]: expectedJsonObject } — the parsed contents of
 * every case's expected.json (verdict, dimensions, tolerance).
 */
function aggregateRuns({ runs, expectations }) {
  const agreementCases = {};
  const accuracyCases = {};

  // Pooled per-dimension values across every case's usable runs, for the
  // "same report, scoped per dimension across all cases" cross-cut view.
  const pooledByDimension = { correctness: [], complexity: [], idiomatic_java: [] };
  const pooledVerdicts = [];

  for (const caseName of Object.keys(runs)) {
    const caseRuns = runs[caseName];
    const n = caseRuns.length;
    const usable = [];
    const failures = [];

    for (let i = 0; i < caseRuns.length; i++) {
      const r = caseRuns[i];
      if (r && r.is_error) {
        failures.push({ run_index: i, reason: r.subtype || 'is_error' });
        continue;
      }
      try {
        const parsed = parseVerdict(r ? r.result : undefined, `${caseName}#${i}`);
        usable.push(parsed);
      } catch (err) {
        failures.push({ run_index: i, reason: err.message });
      }
    }
    const failed = failures.length;

    const verdictAgreement = modalInfo(usable.map((u) => u.verdict));
    const dimensionAgreement = {};
    for (const dim of DIMENSIONS) {
      const values = usable.map((u) => u.dimensions[dim]);
      dimensionAgreement[dim] = modalInfo(values);
      pooledByDimension[dim].push(...values);
    }
    pooledVerdicts.push(...usable.map((u) => u.verdict));

    agreementCases[caseName] = {
      n,
      failed,
      failures,
      verdict: verdictAgreement,
      dimensions: dimensionAgreement,
    };

    const expected = expectations[caseName];
    if (!expected) {
      throw new Error(`aggregateRuns: no expectation given for case "${caseName}"`);
    }
    const tolerance = expected.tolerance;
    if (typeof tolerance !== 'number' || !Number.isFinite(tolerance)) {
      throw new Error(`aggregateRuns: case "${caseName}" has no numeric tolerance in expected.json`);
    }
    const modalVerdict = verdictAgreement.modal;

    const accDims = {};
    for (const dim of DIMENSIONS) {
      const expectedLevel = expected.dimensions[dim];
      const actualModal = dimensionAgreement[dim].modal;
      const withinTolerance = actualModal !== null && Math.abs(actualModal - expectedLevel) <= tolerance;
      const exactlyEqual = actualModal === expectedLevel;
      accDims[dim] = {
        expected: expectedLevel,
        actual_modal: actualModal,
        within_tolerance: withinTolerance,
        exactly_equal: exactlyEqual,
      };
    }

    accuracyCases[caseName] = {
      n,
      failed,
      verdict: {
        expected: expected.verdict,
        actual_modal: modalVerdict,
        matches: modalVerdict === expected.verdict,
      },
      dimensions: accDims,
    };
  }

  const perDimensionAgreement = {};
  for (const dim of DIMENSIONS) {
    perDimensionAgreement[dim] = modalInfo(pooledByDimension[dim]);
  }

  return {
    agreement: {
      cases: agreementCases,
      per_dimension: perDimensionAgreement,
      per_verdict: modalInfo(pooledVerdicts),
    },
    accuracy: {
      cases: accuracyCases,
    },
  };
}

// ─── Markdown rendering (for --write) ───────────────────────────────────────

function renderAgreementTable(agreement) {
  const lines = [
    '| case | n | failed | verdict modal | verdict agreement | correctness modal | correctness agreement | complexity modal | complexity agreement | idiomatic_java modal | idiomatic_java agreement |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const [caseName, c] of Object.entries(agreement.cases)) {
    const usable = c.verdict.n;
    const fmt = (info) => `${info.modal_count}/${usable}`;
    lines.push(
      `| ${caseName} | ${c.n} | ${c.failed} | ${c.verdict.modal} | ${fmt(c.verdict)} | ` +
      `${c.dimensions.correctness.modal} | ${fmt(c.dimensions.correctness)} | ` +
      `${c.dimensions.complexity.modal} | ${fmt(c.dimensions.complexity)} | ` +
      `${c.dimensions.idiomatic_java.modal} | ${fmt(c.dimensions.idiomatic_java)} |`
    );
  }
  return lines.join('\n');
}

function renderAccuracyTable(accuracy) {
  const lines = [
    '| case | n | failed | expected verdict | actual verdict (modal) | verdict matches | correctness (exp/act/tol/exact) | complexity (exp/act/tol/exact) | idiomatic_java (exp/act/tol/exact) |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const [caseName, c] of Object.entries(accuracy.cases)) {
    const fmt = (d) => `${d.expected}/${d.actual_modal}/${d.within_tolerance ? 'yes' : 'no'}/${d.exactly_equal ? 'yes' : 'no'}`;
    lines.push(
      `| ${caseName} | ${c.n} | ${c.failed} | ${c.verdict.expected} | ${c.verdict.actual_modal} | ${c.verdict.matches ? 'yes' : 'no'} | ` +
      `${fmt(c.dimensions.correctness)} | ${fmt(c.dimensions.complexity)} | ${fmt(c.dimensions.idiomatic_java)} |`
    );
  }
  return lines.join('\n');
}

/**
 * The "Headline numbers, with denominators" paragraph that used to be hand-authored prose living
 * inside the '## Accuracy (generated)' section, sharing upsertSection's heading-to-next-heading
 * replacement span with renderAccuracyTable's output. upsertSection cannot distinguish generated
 * content from hand-authored prose within the same span, so every --write silently deleted this
 * paragraph (see .planning/debug/calibration-aggregate-drops-headline-paragraph.md). Folding its
 * numbers into the generator removes the drift/content-loss risk: the paragraph is now content
 * the upsert legitimately owns and regenerates correctly on every run, computed from the exact
 * same aggregateRuns() output the table above it already renders.
 *
 * "Verdict agreement" (fully-agreeing cases, i.e. every run of that case returned the same
 * verdict) is read from `agreement`, not `accuracy` — accuracy's verdict.matches answers a
 * different question (does the modal verdict match expected.json), never whether the case's own
 * runs agreed with each other.
 */
function renderAccuracyHeadline(agreement, accuracy) {
  const caseNames = Object.keys(accuracy.cases);
  const total = caseNames.length;

  const fullAgreementCases = caseNames.filter((name) => {
    const v = agreement.cases[name].verdict;
    return v.n > 0 && v.modal_count === v.n;
  });
  const agreementNs = new Set(fullAgreementCases.map((name) => agreement.cases[name].verdict.n));
  const agreementLabel = agreementNs.size === 1 ? `${[...agreementNs][0]}/${[...agreementNs][0]}` : 'full';

  const verdictAccuracyCount = caseNames.filter((name) => accuracy.cases[name].verdict.matches).length;

  const exactCount = {};
  const toleranceCount = {};
  for (const dim of DIMENSIONS) {
    exactCount[dim] = caseNames.filter((name) => accuracy.cases[name].dimensions[dim].exactly_equal).length;
    toleranceCount[dim] = caseNames.filter((name) => accuracy.cases[name].dimensions[dim].within_tolerance).length;
  }

  return (
    `**Headline numbers, with denominators:** verdict agreement ${fullAgreementCases.length}/${total} cases ` +
    `at ${agreementLabel}; verdict accuracy ${verdictAccuracyCount}/${total} cases matching \`expected.json\`. ` +
    `Dimension-level exact match against \`expected.json\`: correctness ${exactCount.correctness}/${total}, ` +
    `complexity ${exactCount.complexity}/${total}, idiomatic_java ${exactCount.idiomatic_java}/${total}. ` +
    `Dimension-level within-tolerance (±1) match: correctness ${toleranceCount.correctness}/${total}, ` +
    `complexity ${toleranceCount.complexity}/${total}, idiomatic_java ${toleranceCount.idiomatic_java}/${total}.`
  );
}

/**
 * Upsert one `## <heading>` section's body by heading text, never a
 * whole-file overwrite — the same precedent as textbook.cjs's mergeTextbook.
 * If the heading does not exist yet, it is appended at the end of the file.
 */
function upsertSection(markdown, heading, body) {
  const headingLine = `## ${heading}`;
  const lines = markdown.split('\n');
  const headingIdx = lines.findIndex((l) => l.trim() === headingLine);

  const newBlock = [headingLine, '', body.trim(), ''];

  if (headingIdx === -1) {
    // Append at end of file, with exactly one blank line separating it
    // from whatever came before.
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
    return lines.concat(['', ...newBlock]).join('\n').replace(/\n+$/, '\n');
  }

  // Find the next top-level (##) heading after this one, or EOF.
  let endIdx = lines.length;
  for (let i = headingIdx + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  const before = lines.slice(0, headingIdx);
  const after = lines.slice(endIdx);
  const merged = before.concat(newBlock, after);
  return merged.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n+$/, '\n');
}

// ─── cmdCalibrationAggregate ────────────────────────────────────────────────

function parseNamedArgs(args, booleanFlags) {
  const result = {};
  for (const flag of booleanFlags) {
    result[flag] = args.includes(`--${flag}`);
  }
  return result;
}

function readRunsFromDisk(runsDir) {
  const runs = {};
  let caseNames = [];
  try {
    caseNames = fs.readdirSync(runsDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return runs;
  }
  for (const caseName of caseNames) {
    const caseDir = path.join(runsDir, caseName);
    const files = fs.readdirSync(caseDir).filter((f) => /^run-\d+\.json$/.test(f)).sort();
    runs[caseName] = files.map((f) => core.readJson(path.join(caseDir, f), { is_error: true, subtype: 'unreadable', result: '' }));
  }
  return runs;
}

function readExpectationsFromDisk(fixturesDir, caseNames) {
  const expectations = {};
  for (const caseName of caseNames) {
    const p = path.join(fixturesDir, caseName, 'expected.json');
    expectations[caseName] = core.readJson(p, null);
  }
  return expectations;
}

function cmdCalibrationAggregate(args, raw) {
  const { write } = parseNamedArgs(args, ['write']);

  const fixturesDir = path.join(paths.repoRoot(), 'katana', 'fixtures', 'rubric-calibration');
  const runsDir = path.join(fixturesDir, 'runs');

  const runs = readRunsFromDisk(runsDir);
  const expectations = readExpectationsFromDisk(fixturesDir, Object.keys(runs));

  const missingExpectation = Object.keys(runs).filter((c) => !expectations[c]);
  if (missingExpectation.length > 0) {
    core.error(`no expected.json found for case(s): ${missingExpectation.join(', ')}`);
  }

  const result = aggregateRuns({ runs, expectations });

  if (write) {
    const calibrationPath = path.join(fixturesDir, 'CALIBRATION.md');
    const current = fs.readFileSync(calibrationPath, 'utf-8');
    let updated = upsertSection(current, 'Agreement (generated)', renderAgreementTable(result.agreement));
    const accuracyBody = `${renderAccuracyTable(result.accuracy)}\n\n${renderAccuracyHeadline(result.agreement, result.accuracy)}`;
    updated = upsertSection(updated, 'Accuracy (generated)', accuracyBody);
    core.atomicWriteFileSync(calibrationPath, updated);
    result.written_to = calibrationPath;
  }

  core.output(result, raw);
}

module.exports = {
  parseVerdict,
  aggregateRuns,
  modalInfo,
  upsertSection,
  renderAccuracyTable,
  renderAccuracyHeadline,
  cmdCalibrationAggregate,
};
