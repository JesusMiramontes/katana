const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { katana, tempDataRepo } = require('./helpers.cjs');

// These tests fork mvn through `katana-tools test`; they are meaningless
// without it, so skip rather than fail when it is absent.
const HAS_MVN = spawnSync('mvn', ['-v'], { stdio: 'ignore' }).error === undefined;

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
