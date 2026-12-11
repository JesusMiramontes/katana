const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, katana, tempDataRepo } = require('./helpers.cjs');
const { decideVerdict } = require('../bin/lib/maven.cjs');

// These tests fork mvn through `katana-tools test`; they are meaningless
// without it, so skip rather than fail when it is absent.
const HAS_MVN = spawnSync('mvn', ['-v'], { stdio: 'ignore' }).error === undefined;

// ─── Block 1: the pure verdict mapping, no Maven, never skips ─────────────
// Sub-millisecond and has no mvn dependency. CI asserts "# skipped 0" on the
// TAP output, so none of these may be HAS_MVN-guarded.

test('a timed-out fork reports TIMEOUT, not NOT-VERIFIED/compile-error', () => {
  const result = decideVerdict({
    exitCode: 1,
    parsed: { present: false },
    dumpPresent: true,
    mavenTimedOut: false,
  });
  assert.deepEqual(result, { verdict: 'TIMEOUT', reason: 'fork-timeout' });
});

test('a Node-level maven hang reports TIMEOUT with a distinct reason, never conflated with a fork timeout', () => {
  const result = decideVerdict({
    exitCode: 1,
    parsed: { present: false },
    dumpPresent: false,
    mavenTimedOut: true,
  });
  assert.deepEqual(result, { verdict: 'TIMEOUT', reason: 'maven-hung' });
});

test('a non-zero exit with no dump and no maven hang is still compile-error', () => {
  const result = decideVerdict({
    exitCode: 1,
    parsed: { present: false },
    dumpPresent: false,
    mavenTimedOut: false,
  });
  assert.deepEqual(result, { verdict: 'NOT-VERIFIED', reason: 'compile-error' });
});

test('a zero exit with no report is no-report', () => {
  const result = decideVerdict({
    exitCode: 0,
    parsed: { present: false },
    dumpPresent: false,
    mavenTimedOut: false,
  });
  assert.deepEqual(result, { verdict: 'NOT-VERIFIED', reason: 'no-report' });
});

test('a present report with zero tests is zero-tests', () => {
  const result = decideVerdict({
    exitCode: 0,
    parsed: { present: true, tests: 0, failures: 0, errors: 0 },
    dumpPresent: false,
    mavenTimedOut: false,
  });
  assert.deepEqual(result, { verdict: 'NOT-VERIFIED', reason: 'zero-tests' });
});

test('a present report with a failure is FAIL/assertions-failed', () => {
  const result = decideVerdict({
    exitCode: 0,
    parsed: { present: true, tests: 6, failures: 1, errors: 0 },
    dumpPresent: false,
    mavenTimedOut: false,
  });
  assert.deepEqual(result, { verdict: 'FAIL', reason: 'assertions-failed' });
});

test('a dump file that survived the sweep cannot turn a passing report into TIMEOUT', () => {
  const result = decideVerdict({
    exitCode: 0,
    parsed: { present: true, tests: 6, failures: 0, errors: 0 },
    dumpPresent: true,
    mavenTimedOut: false,
  });
  assert.deepEqual(result, { verdict: 'PASS', reason: 'all-passed' });
});

// ─── Block 2: one real hanging run, HAS_MVN-guarded ────────────────────────

/**
 * katana() with a short test_timeout_sec, via the KATANA_LOCAL_CONFIG_PATH
 * test-only seam (mirrors the existing KATANA_SETTINGS_LOCAL_PATH/
 * KATANA_DATA_REPO seams in test/record-migrate.test.cjs) so this never
 * touches the real, gitignored .katana.local.json.
 */
function katanaWithTimeout(args, { dataRepo, testTimeoutSec }) {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-localconfig-'));
  const configPath = path.join(configDir, '.katana.local.json');
  fs.writeFileSync(configPath, JSON.stringify({ test_timeout_sec: testTimeoutSec }));
  const env = {
    ...process.env,
    KATANA_DATA_REPO: dataRepo,
    KATANA_LOCAL_CONFIG_PATH: configPath,
  };
  const r = spawnSync('node', [path.join(ROOT, 'bin', 'katana-tools.cjs'), ...args], {
    cwd: ROOT, env, encoding: 'utf8',
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (_) { /* not JSON */ }
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

test('a spinning solution reports TIMEOUT/fork-timeout, and a later passing run does not', (t) => {
  if (!HAS_MVN) {
    t.skip('mvn not on PATH');
    return;
  }
  const dataRepo = tempDataRepo();
  const scaffolded = katana(['scaffold', 'problem', '--slug', 'two-sum'], { dataRepo });
  assert.equal(scaffolded.json.scaffolded, true, JSON.stringify(scaffolded.json));

  const solutionPath = path.join(
    dataRepo, 'practice', 'src', 'main', 'java', 'katana', 'arrayshashing', 'TwoSum.java'
  );
  const testPath = path.join(
    dataRepo, 'practice', 'src', 'test', 'java', 'katana', 'arrayshashing', 'TwoSumTest.java'
  );
  assert.ok(fs.existsSync(solutionPath), `expected generated solution file at ${solutionPath}`);
  assert.ok(fs.existsSync(testPath), `expected generated test file at ${testPath}`);

  // Keep the real package lines byte-identical rather than guessing them.
  const solutionOriginal = fs.readFileSync(solutionPath, 'utf8');
  const solutionPackageLine = solutionOriginal.split('\n').find((l) => l.startsWith('package '));
  assert.ok(solutionPackageLine, 'generated solution file must declare a package');
  const testOriginal = fs.readFileSync(testPath, 'utf8');
  const testPackageLine = testOriginal.split('\n').find((l) => l.startsWith('package '));
  assert.ok(testPackageLine, 'generated test file must declare a package');

  const hangingSolution = `${solutionPackageLine}

public class TwoSum {
    public int[] solve(int[] nums, int target) {
        long x = 0;
        while (true) { x++; }
    }
}
`;
  fs.writeFileSync(solutionPath, hangingSolution);

  const hangingTest = `${testPackageLine}

import org.junit.jupiter.api.Test;

class TwoSumTest {
    @Test
    void spins() {
        new TwoSum().solve(new int[]{2, 7, 11, 15}, 9);
    }
}
`;
  fs.writeFileSync(testPath, hangingTest);

  // 10-second limit keeps this test to roughly 12 seconds plus first-build
  // compile time, the same order as the two existing Maven tests above.
  const start = Date.now();
  const r = katanaWithTimeout(['test', 'two-sum'], { dataRepo, testTimeoutSec: 10 });
  const elapsedMs = Date.now() - start;
  assert.equal(r.json.verdict, 'TIMEOUT', JSON.stringify(r.json));
  assert.notEqual(r.json.verdict, 'PASS');
  assert.equal(r.json.reason, 'fork-timeout', JSON.stringify(r.json));

  // Close the dump-sweep loop: a trivially-passing solution on the same
  // problem afterward must not inherit the TIMEOUT verdict from the stale
  // dump the hanging run left behind.
  const passingSolution = `${solutionPackageLine}

public class TwoSum {
    public int[] solve(int[] nums, int target) {
        return new int[]{0, 1};
    }
}
`;
  fs.writeFileSync(solutionPath, passingSolution);

  const passingTest = `${testPackageLine}

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class TwoSumTest {
    @Test
    void passes() {
        assertArrayEquals(new int[]{0, 1}, new TwoSum().solve(new int[]{2, 7, 11, 15}, 9));
    }
}
`;
  fs.writeFileSync(testPath, passingTest);

  const r2 = katanaWithTimeout(['test', 'two-sum'], { dataRepo, testTimeoutSec: 10 });
  assert.notEqual(r2.json.verdict, 'TIMEOUT', JSON.stringify(r2.json));

  t.diagnostic(`spinning run wall clock: ${elapsedMs}ms`);
});

test('a zero-@Test run is reported NOT-VERIFIED and never PASS', (t) => {
  if (!HAS_MVN) {
    t.skip('mvn not on PATH');
    return;
  }
  const dataRepo = tempDataRepo();
  const scaffolded = katana(['scaffold', 'problem', '--slug', 'two-sum'], { dataRepo });
  assert.equal(scaffolded.json.scaffolded, true, JSON.stringify(scaffolded.json));

  const testPath = path.join(
    dataRepo, 'practice', 'src', 'test', 'java', 'katana', 'arrayshashing', 'TwoSumTest.java'
  );
  assert.ok(fs.existsSync(testPath), `expected generated test file at ${testPath}`);

  // Keep the real package line byte-identical rather than guessing it.
  const original = fs.readFileSync(testPath, 'utf8');
  const packageLine = original.split('\n').find((l) => l.startsWith('package '));
  assert.ok(packageLine, 'generated test file must declare a package');

  // Deliberately declares zero @Test methods. A grader that reports "correct"
  // for a run that executed nothing is the worst failure this system can have,
  // so zero tests must map to NOT-VERIFIED and can never reach PASS.
  const mutated = `${packageLine}

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.DisplayName;
import static org.junit.jupiter.api.Assertions.*;

class TwoSumTest {
}
`;
  fs.writeFileSync(testPath, mutated);

  const r = katana(['test', 'two-sum'], { dataRepo });
  assert.equal(r.json.verdict, 'NOT-VERIFIED', JSON.stringify(r.json));
  assert.notEqual(r.json.verdict, 'PASS', JSON.stringify(r.json));
  assert.ok(
    ['zero-tests', 'no-report'].includes(r.json.reason),
    `reason: ${r.json.reason}`
  );
});

test('the verdict mapping is actually reached for an untouched scaffold', (t) => {
  if (!HAS_MVN) {
    t.skip('mvn not on PATH');
    return;
  }
  const dataRepo = tempDataRepo();
  const scaffolded = katana(['scaffold', 'problem', '--slug', 'two-sum'], { dataRepo });
  assert.equal(scaffolded.json.scaffolded, true, JSON.stringify(scaffolded.json));

  const r = katana(['test', 'two-sum'], { dataRepo });
  assert.ok(r.json, `expected parseable JSON, got stdout: ${r.stdout}`);
  assert.ok(
    typeof r.json.reason === 'string' && r.json.reason.length > 0,
    `reason: ${JSON.stringify(r.json.reason)}`
  );
  assert.ok(
    ['PASS', 'FAIL', 'NOT-VERIFIED'].includes(r.json.verdict),
    `verdict: ${r.json.verdict}`
  );
});
