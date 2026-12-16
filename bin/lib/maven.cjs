/**
 * Maven — the process oracle. This is the one module where a verdict is
 * decided. `mvn` runs only through runMaven(), which sets JAVA_HOME
 * on the child process only, and the verdict is built from the exit
 * code plus `target/surefire-reports/<FQCN>.txt`, never from stdout
 *. A zero-test run can never become PASS.
 */

const fs = require('fs');
const path = require('path');
const paths = require('./paths.cjs');
const catalog = require('./catalog.cjs');
const scaffold = require('./scaffold.cjs');
const { error, output, assertSlug, execCmd } = require('./core.cjs');

const VERDICTS = Object.freeze(['PASS', 'FAIL', 'NOT-VERIFIED', 'TIMEOUT']);

// Match a stale or fresh surefire thread dump, e.g.
// TwoSumTest-jvmRun1.dump or TwoSumTest-jvmRun1.dumpstream.
const JVM_DUMP_RE = /-jvmRun\d+\.dump(stream)?$/;

// ─── JDK resolution ──────────────────────────────────────────────────

function resolveJavaHome() {
  const target = paths.javaTarget();
  const result = execCmd('/usr/libexec/java_home', ['-v', target]);
  if (result.exitCode === 0) {
    return { javaHome: result.stdout.trim(), target, resolved: true };
  }
  return { javaHome: null, target, resolved: false, detail: result.stderr };
}

// ─── mvn child process ──────────────────────────────────────────────────────

function runMaven(mvnArgs, opts = {}) {
  const jh = resolveJavaHome();
  const env = { ...process.env };
  if (jh.resolved) env.JAVA_HOME = jh.javaHome; // per-child only; nothing global changes
  const result = execCmd('mvn', mvnArgs, { cwd: paths.practiceDir(), env, ...opts });
  return { ...result, javaHome: jh };
}

// ─── Surefire report parsing (the only source of counts) ─────────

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

// ─── Stale surefire-dump sweep ───────────────────────────────────
//
// *-jvmRun*.dump and *.dumpstream files accumulate in
// target/surefire-reports/ and are never cleaned by Maven, so without a
// sweep one timeout makes every later run on that problem report TIMEOUT
// forever — the mirror image of the stale-report false PASS the existing
// stale-report delete already prevents. Unlink only entries whose basename
// matches JVM_DUMP_RE, resolved from path.dirname(derived.report) where
// derived comes from the already-assertSlug-validated slug: never a
// recursive or glob delete, never a path built from user text.

function sweepStaleDumps(reportPath) {
  const reportsDir = path.dirname(reportPath);
  if (!fs.existsSync(reportsDir)) return;
  for (const entry of fs.readdirSync(reportsDir)) {
    if (JVM_DUMP_RE.test(entry)) {
      try { fs.unlinkSync(path.join(reportsDir, entry)); } catch { /* already gone */ }
    }
  }
}

function hasDump(reportPath) {
  const reportsDir = path.dirname(reportPath);
  if (!fs.existsSync(reportsDir)) return false;
  return fs.readdirSync(reportsDir).some((entry) => JVM_DUMP_RE.test(entry));
}

// ─── Verdict mapping ────────────────────────────────────
//
// The one place a verdict is produced. There is no code path from
// tests === 0 to PASS. The grader seeing zero failures and saying "correct"
// on a run that never executed is the worst failure in this system
//. Both timeout branches are evaluated before the
// compile-error branch, because mapping a timeout to
// NOT-VERIFIED/compile-error is actively misleading.
//
// fork-timeout means surefire killed its own forked JVM: the primary
// mechanism, which leaks nothing. maven-hung means the Node-level backstop
// fired because `mvn` itself never got as far as owning a fork (dependency
// resolution, a wedged JVM) — this carries a real, bounded orphan risk that
// fork-timeout does not, so the two reasons must never be conflated.
function decideVerdict({ exitCode, parsed, dumpPresent, mavenTimedOut }) {
  if (!parsed.present) {
    if (mavenTimedOut) return { verdict: 'TIMEOUT', reason: 'maven-hung' };
    if (exitCode !== 0 && dumpPresent) return { verdict: 'TIMEOUT', reason: 'fork-timeout' };
    if (exitCode !== 0) return { verdict: 'NOT-VERIFIED', reason: 'compile-error' };
    return { verdict: 'NOT-VERIFIED', reason: 'no-report' };
  }
  if (parsed.tests === 0) return { verdict: 'NOT-VERIFIED', reason: 'zero-tests' };
  if (parsed.failures > 0 || parsed.errors > 0) return { verdict: 'FAIL', reason: 'assertions-failed' };
  return { verdict: 'PASS', reason: 'all-passed' };
}

// ─── test <slug> ─────────────────────────────────────────────

function cmdTest(args, raw) {
  const slug = assertSlug(args[1], 'problem slug');

  const record = catalog.findRecord(slug);
  if (!record) {
    error('No catalog record for ' + slug + '. Scaffold it first.');
  }

  // Which test class: the problem's own, or — only when asked explicitly with --followup —
  // a follow-up's. Inside a follow-up run a plain `test <slug>` on the follow-up's own problem
  // is refused rather than silently running the original class. --standalone (used by
  // workflows that run alongside a session, e.g. the interview) ignores current.json.
  const fIdx = args.indexOf('--followup');
  const followupId = fIdx !== -1 ? args[fIdx + 1] : null;
  const standalone = args.includes('--standalone');
  const cur = standalone ? null : require('./core.cjs').readJson(path.join(paths.sessionDir(), 'current.json'), null);
  const inFollowup = cur && cur.flow === 'followup' && cur.problem === slug;
  if (followupId !== null && followupId !== undefined) {
    assertSlug(followupId, 'follow-up id');
    if (!inFollowup || !cur.followup || cur.followup.id !== followupId) {
      error(`--followup ${followupId} does not match the follow-up in progress` +
        (inFollowup && cur.followup ? ` (${cur.followup.id})` : ''));
    }
  } else if (inFollowup) {
    const hint = cur.followup ? ` --followup ${cur.followup.id}` : '';
    error(`a follow-up on ${slug} is in progress; run \`katana-tools test ${slug}${hint}\``);
  }

  const derived = followupId
    ? require('./followup.cjs').followupPaths(record, followupId)
    : scaffold.derivePaths(record);

  // Delete any stale report before the run - a stale report from a previous
  // run is the most plausible way to report a PASS for a run that did not
  // happen.
  if (fs.existsSync(derived.report)) {
    fs.unlinkSync(derived.report);
  }

  // Sweep stale surefire dumps before the run - see sweepStaleDumps
  // for why this is the single most important correctness detail here.
  sweepStaleDumps(derived.report);

  const timeoutSec = paths.testTimeoutSec();
  // Node-level backstop: only ever fires when surefire never got far enough
  // to own a fork. The 30-second margin must exceed Maven startup; measured
  // startup overhead on a real run was about 2 seconds, so 30 is safe.
  const execOpts = { timeout: (timeoutSec + 30) * 1000, killSignal: 'SIGKILL' };

  let result = runMaven([
    '-q', '-o', '-B', '-f', paths.pomPath(),
    '-Dtest=' + derived.class + 'Test',
    '-Dsurefire.failIfNoSpecifiedTests=false',
    '-Dsurefire.timeout=' + timeoutSec,
    'test',
  ], execOpts);

  let warmed = false;
  const offlineFailure = result.exitCode !== 0 && !result.timedOut &&
    /Cannot access|was cached in the local repository|ResolutionException|offline mode/i.test(
      result.stdout + result.stderr
    );
  if (offlineFailure) {
    result = runMaven([
      '-q', '-B', '-f', paths.pomPath(),
      '-Dtest=' + derived.class + 'Test',
      '-Dsurefire.failIfNoSpecifiedTests=false',
      '-Dsurefire.timeout=' + timeoutSec,
      'test',
    ], execOpts);
    warmed = true;
  }

  // Full stdout/stderr go to scratch, never into the orchestrator context
  //. Only the path is returned.
  const scratchDir = paths.scratchDir();
  fs.mkdirSync(scratchDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const logPath = path.join(scratchDir, 'mvn-' + slug + '-' + ts + '.log');
  fs.writeFileSync(logPath, '--- stdout ---\n' + result.stdout + '\n--- stderr ---\n' + result.stderr + '\n');

  const parsed = parseSurefireReport(derived.report);

  // Because the sweep ran before this run, any dump found now is necessarily
  // from this run - no mtime comparison needed.
  const dumpPresent = hasDump(derived.report);

  const { verdict, reason } = decideVerdict({
    exitCode: result.exitCode,
    parsed,
    dumpPresent,
    mavenTimedOut: result.timedOut,
  });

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
    timed_out: result.timedOut === true,
    java_home: result.javaHome.javaHome,
    java_target: result.javaHome.target,
    java_resolved: result.javaHome.resolved,
    warmed,
  };

  if (!result.javaHome.resolved) {
    out.java_warning = 'JDK ' + result.javaHome.target + ' not found via /usr/libexec/java_home - ' +
      'mvn forked on its default JDK. Run the katana-setup skill to install it.';
  }

  output(out, raw);
}

module.exports = { cmdTest, runMaven, parseSurefireReport, resolveJavaHome, decideVerdict, VERDICTS };
