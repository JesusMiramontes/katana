/**
 * Maven — the process oracle. This is the one module where a verdict is
 * decided (D-06). `mvn` runs only through runMaven(), which sets JAVA_HOME
 * on the child process only (D-14), and the verdict is built from the exit
 * code plus `target/surefire-reports/<FQCN>.txt`, never from stdout
 * (CODE-05). A zero-test run can never become PASS (CODE-06).
 */

const fs = require('fs');
const path = require('path');
const paths = require('./paths.cjs');
const catalog = require('./catalog.cjs');
const scaffold = require('./scaffold.cjs');
const { error, output, assertSlug, execCmd } = require('./core.cjs');

const VERDICTS = Object.freeze(['PASS', 'FAIL', 'NOT-VERIFIED']);

// ─── JDK resolution (D-14) ──────────────────────────────────────────────────

function resolveJavaHome() {
  const target = paths.javaTarget();
  const result = execCmd('/usr/libexec/java_home', ['-v', target]);
  if (result.exitCode === 0) {
    return { javaHome: result.stdout.trim(), target, resolved: true };
  }
  return { javaHome: null, target, resolved: false, detail: result.stderr };
}

// ─── mvn child process ──────────────────────────────────────────────────────

function runMaven(mvnArgs) {
  const jh = resolveJavaHome();
  const env = { ...process.env };
  if (jh.resolved) env.JAVA_HOME = jh.javaHome; // per-child only; nothing global changes
  const result = execCmd('mvn', mvnArgs, { cwd: paths.practiceDir(), env });
  return { ...result, javaHome: jh };
}

// ─── Surefire report parsing (CODE-05 - the only source of counts) ─────────

function parseSurefireReport(reportPath) {
  if (!fs.existsSync(reportPath)) {
    return { present: false, tests: 0, failures: 0, errors: 0, skipped: 0, first_failure: null };
  }

  const content = fs.readFileSync(reportPath, 'utf-8');
  const stat = fs.statSync(reportPath);
  const summaryMatch = content.match(
    /Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+),\s*Skipped:\s*(\d+)/
  );

  if (!summaryMatch) {
    return { present: true, tests: 0, failures: 0, errors: 0, skipped: 0, first_failure: null, report_mtime: stat.mtimeMs };
  }

  const tests = parseInt(summaryMatch[1], 10);
  const failures = parseInt(summaryMatch[2], 10);
  const errors = parseInt(summaryMatch[3], 10);
  const skipped = parseInt(summaryMatch[4], 10);

  let firstFailure = null;
  const lines = content.split('\n');
  const summaryLineIdx = lines.findIndex((l) => /Tests run:\s*\d+,\s*Failures:/.test(l));
  if ((failures > 0 || errors > 0) && summaryLineIdx !== -1) {
    const after = lines.slice(summaryLineIdx + 1).filter((l) => l.trim().length > 0);
    if (after.length > 0) {
      const block = after.slice(0, 12);
      firstFailure = {
        display_name: block[0] ? block[0].trim() : null,
        detail: block.join('\n'),
      };
    }
  }

  return {
    present: true,
    tests,
    failures,
    errors,
    skipped,
    first_failure: firstFailure,
    report_mtime: stat.mtimeMs,
  };
}

// ─── test <slug> (CODE-04/05/06) ─────────────────────────────────────────────

function cmdTest(args, raw) {
  const slug = assertSlug(args[1], 'problem slug');

  const record = catalog.findRecord(slug);
  if (!record) {
    error('No catalog record for ' + slug + '. Scaffold it first.');
  }

  const derived = scaffold.derivePaths(record);

  // Delete any stale report before the run - a stale report from a previous
  // run is the most plausible way to report a PASS for a run that did not
  // happen (T-03-03).
  if (fs.existsSync(derived.report)) {
    fs.unlinkSync(derived.report);
  }

  let result = runMaven([
    '-q', '-o', '-B', '-f', paths.pomPath(),
    '-Dtest=' + derived.class + 'Test',
    '-Dsurefire.failIfNoSpecifiedTests=false',
    'test',
  ]);

  let warmed = false;
  const offlineFailure = result.exitCode !== 0 &&
    /Cannot access|was cached in the local repository|ResolutionException|offline mode/i.test(
      result.stdout + result.stderr
    );
  if (offlineFailure) {
    result = runMaven([
      '-q', '-B', '-f', paths.pomPath(),
      '-Dtest=' + derived.class + 'Test',
      '-Dsurefire.failIfNoSpecifiedTests=false',
      'test',
    ]);
    warmed = true;
  }

  // Full stdout/stderr go to scratch, never into the orchestrator context
  // (T-03-06). Only the path is returned.
  const scratchDir = paths.scratchDir();
  fs.mkdirSync(scratchDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const logPath = path.join(scratchDir, 'mvn-' + slug + '-' + ts + '.log');
  fs.writeFileSync(logPath, '--- stdout ---\n' + result.stdout + '\n--- stderr ---\n' + result.stderr + '\n');

  const parsed = parseSurefireReport(derived.report);

  // Verdict mapping (CODE-06): there is no code path from tests === 0 to
  // PASS. The grader seeing zero failures and saying "correct" on a run that
  // never executed is the worst failure in this system (PITFALLS.md line
  // 323). Evaluated strictly in this order.
  let verdict;
  let reason;
  if (!parsed.present) {
    if (result.exitCode !== 0) {
      verdict = 'NOT-VERIFIED';
      reason = 'compile-error';
    } else {
      verdict = 'NOT-VERIFIED';
      reason = 'no-report';
    }
  } else if (parsed.tests === 0) {
    verdict = 'NOT-VERIFIED';
    reason = 'zero-tests';
  } else if (parsed.failures > 0 || parsed.errors > 0) {
    verdict = 'FAIL';
    reason = 'assertions-failed';
  } else {
    verdict = 'PASS';
    reason = 'all-passed';
  }

  const out = {
    verdict,
    reason,
    tests: parsed.tests,
    failures: parsed.failures,
    errors: parsed.errors,
    skipped: parsed.skipped,
    first_failure: parsed.first_failure,
    fqcn: derived.fqcn,
    report: derived.report,
    log: logPath,
    exit_code: result.exitCode,
    java_home: result.javaHome.javaHome,
    java_target: result.javaHome.target,
    java_resolved: result.javaHome.resolved,
    warmed,
  };

  if (!result.javaHome.resolved) {
    out.java_warning = 'JDK ' + result.javaHome.target + ' not found via /usr/libexec/java_home - ' +
      'mvn forked on its default JDK. Run the katana-setup skill to install it (SET-01).';
  }

  output(out, raw);
}

module.exports = { cmdTest, runMaven, parseSurefireReport, resolveJavaHome, VERDICTS };
