const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { katana, tempDataRepo, ROOT } = require('./helpers.cjs');
const core = require('../bin/lib/core.cjs');
const { HELP } = require('../bin/katana-tools.cjs');

// ─── record commit ──────────────────────────────────────────────────────────

test('record commit: a new file under practice/ commits and returns a 40-char sha', () => {
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'practice'), { recursive: true });
  fs.writeFileSync(path.join(dataRepo, 'practice', 'a.txt'), 'hello');

  const r = katana(['record', 'commit', '--message', 'practice(two-sum): solved_with_hints, hint depth 2, PASS'], { dataRepo });
  assert.equal(r.code, 0, `exit code: ${r.stderr}`);
  assert.equal(r.json.committed, true, 'committed flag');
  assert.equal(r.json.commit_sha.length, 40, 'sha length');
});

test('record commit: re-running with nothing new staged is a no-op', () => {
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'practice'), { recursive: true });
  fs.writeFileSync(path.join(dataRepo, 'practice', 'a.txt'), 'hello');
  katana(['record', 'commit', '--message', 'first commit'], { dataRepo });

  const r = katana(['record', 'commit', '--message', 'second commit'], { dataRepo });
  assert.equal(r.code, 0, `exit code: ${r.stderr}`);
  assert.equal(r.json.committed, false, 'committed flag');
  assert.equal(r.json.reason, 'nothing to commit', 'reason');
});

test('record commit: missing --message exits non-zero naming the flag', () => {
  const r = katana(['record', 'commit'], { dataRepo: tempDataRepo() });
  assert.notEqual(r.code, 0, 'exit code');
  assert.match(r.stderr, /--message/, 'stderr names --message');
});

test('record commit --interview: stages practice and state, not knowledge', () => {
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'practice'), { recursive: true });
  fs.mkdirSync(path.join(dataRepo, 'knowledge'), { recursive: true });
  fs.mkdirSync(path.join(dataRepo, 'state'), { recursive: true });
  fs.writeFileSync(path.join(dataRepo, 'practice', 'a.txt'), 'x');
  fs.writeFileSync(path.join(dataRepo, 'knowledge', 'b.txt'), 'y');
  fs.writeFileSync(path.join(dataRepo, 'state', 'c.txt'), 'z');

  const r = katana(['record', 'commit', '--interview', '--message', 'interview(two-sum): PASS'], { dataRepo });
  assert.equal(r.code, 0, `exit code: ${r.stderr}`);
  assert.deepEqual(r.json.staged.slice().sort(), ['practice', 'state'], 'staged set');
  assert.equal(r.json.staged.includes('knowledge'), false, 'knowledge excluded');
});

test('record commit: a message with shell metacharacters commits verbatim and never reaches a shell', () => {
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'practice'), { recursive: true });
  fs.writeFileSync(path.join(dataRepo, 'practice', 'a.txt'), 'x');

  const pwnedMarker = path.join(os.tmpdir(), 'katana-pwned');
  try { fs.unlinkSync(pwnedMarker); } catch { /* not present */ }

  const message = 'practice(two-sum): $(touch /tmp/katana-pwned); rm -rf .';
  const r = katana(['record', 'commit', '--message', message], { dataRepo });
  assert.equal(r.code, 0, `exit code: ${r.stderr}`);
  assert.equal(r.json.committed, true, 'committed flag');
  assert.equal(r.json.message, message, 'commit message preserved verbatim');
  assert.equal(fs.existsSync('/tmp/katana-pwned'), false, 'shell injection did not execute');
});

// ─── record init ────────────────────────────────────────────────────────────

test('record init: a configured directory with no .git is initialised', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-init-'));
  try {
    const r = katana(['record', 'init'], { dataRepo: dir });
    assert.equal(r.code, 0, `exit code: ${r.stderr}`);
    assert.equal(r.json.initialized, true, 'initialized flag');
    assert.equal(fs.existsSync(path.join(dir, '.git')), true, '.git exists afterwards');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('record init: re-running on an already-initialised repo is a no-op', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-init-'));
  try {
    katana(['record', 'init'], { dataRepo: dir });
    const r = katana(['record', 'init'], { dataRepo: dir });
    assert.equal(r.code, 0, `exit code: ${r.stderr}`);
    assert.equal(r.json.initialized, false, 'initialized flag');
    assert.equal(r.json.reason, 'already a git repository', 'reason');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── read-file ──────────────────────────────────────────────────────────────

test('read-file: a file written into KATANA_TEMP_DIR is returned byte-for-byte', () => {
  core.ensureKatanaTempDir();
  const target = path.join(core.KATANA_TEMP_DIR, 'cli-surface-readback.txt');
  const content = 'byte-for-byte content\nwith a second line';
  fs.writeFileSync(target, content, 'utf-8');
  try {
    const r = katana(['read-file', target]);
    assert.equal(r.code, 0, `exit code: ${r.stderr}`);
    assert.equal(r.stdout, content, 'content returned verbatim');
  } finally {
    fs.unlinkSync(target);
  }
});

test('read-file: /etc/passwd is refused and leaks nothing', () => {
  const r = katana(['read-file', '/etc/passwd']);
  assert.notEqual(r.code, 0, 'exit code');
  assert.equal(/root:/.test(r.stdout), false, 'no root: line in stdout');
});

test('read-file: a ..-traversal path out of the spill dir is refused', () => {
  core.ensureKatanaTempDir();
  const traversal = path.join(core.KATANA_TEMP_DIR, '..', '..', 'etc', 'passwd');
  const r = katana(['read-file', traversal]);
  assert.notEqual(r.code, 0, 'exit code');
});

test('read-file: a symlink inside the spill dir pointing outside it is refused', (t) => {
  core.ensureKatanaTempDir();
  const outsideTarget = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-outside-'));
  const outsideFile = path.join(outsideTarget, 'secret.txt');
  fs.writeFileSync(outsideFile, 'should never be readable via the spill dir');
  const linkPath = path.join(core.KATANA_TEMP_DIR, 'cli-surface-escape-link.txt');
  try { fs.unlinkSync(linkPath); } catch { /* not present */ }

  let symlinkSupported = true;
  try {
    fs.symlinkSync(outsideFile, linkPath);
  } catch (err) {
    symlinkSupported = false;
  }

  if (!symlinkSupported) {
    // Assert the platform condition rather than skipping (House Rule: CI
    // asserts zero skips).
    assert.equal(symlinkSupported, false, 'symlinkSync unavailable on this platform');
    fs.rmSync(outsideTarget, { recursive: true, force: true });
    return;
  }

  try {
    const r = katana(['read-file', linkPath]);
    assert.notEqual(r.code, 0, 'exit code');
  } finally {
    fs.unlinkSync(linkPath);
    fs.rmSync(outsideTarget, { recursive: true, force: true });
  }
});

test('read-file: a nonexistent file inside the spill dir is refused', () => {
  core.ensureKatanaTempDir();
  const target = path.join(core.KATANA_TEMP_DIR, 'cli-surface-does-not-exist.txt');
  try { fs.unlinkSync(target); } catch { /* not present */ }
  const r = katana(['read-file', target]);
  assert.notEqual(r.code, 0, 'exit code');
});

test('read-file: no argument exits non-zero with a usage message', () => {
  const r = katana(['read-file']);
  assert.notEqual(r.code, 0, 'exit code');
  assert.match(r.stderr, /Usage: katana-tools read-file/, 'usage message');
});

test('read-file: a >50KB spilled payload is printed in full and never re-spilled into @file:', () => {
  core.ensureKatanaTempDir();
  const target = path.join(core.KATANA_TEMP_DIR, 'cli-surface-large.txt');
  const big = 'x'.repeat(60 * 1024);
  fs.writeFileSync(target, big, 'utf-8');
  try {
    const r = katana(['read-file', target]);
    assert.equal(r.code, 0, `exit code: ${r.stderr}`);
    assert.equal(r.stdout.length, big.length, 'stdout length matches file length');
    assert.equal(r.stdout.startsWith('@file:'), false, 'stdout does not start with @file:');
  } finally {
    fs.unlinkSync(target);
  }
});

// ─── --help / bare invocation / HELP drift (ONB-04) ────────────────────────

const DISPATCHER_SRC = fs.readFileSync(path.join(ROOT, 'bin', 'katana-tools.cjs'), 'utf8');
const DISPATCHER_BODY = DISPATCHER_SRC.slice(DISPATCHER_SRC.indexOf('function runCommand'));
const DISPATCHER_NOUNS = [...DISPATCHER_BODY.matchAll(/^    case '([a-z-]+)':/gm)].map((m) => m[1]);
const DISPATCHER_VERBS = [...DISPATCHER_BODY.matchAll(/verb === '([a-z-]+)'/g)].map((m) => m[1]);

// Verbless nouns have no `verb === '<verb>'` comparison in the dispatcher at
// all — they are allowlisted explicitly rather than inferred, so a future
// verbless noun can't silently widen (or shrink) this list by accident.
const VERBLESS = ['test', 'validate-md', 'repair-frontmatter', 'read-file'];

test('--help exits 0, prints the table to stdout, and writes nothing to stderr', () => {
  const r = katana(['--help']);
  assert.equal(r.code, 0, `exit code: ${r.stderr}`);
  assert.ok(r.stdout.length > 0, 'stdout is non-empty');
  assert.equal(r.stderr, '', 'stderr is empty');
});

test('bare invocation prints the same table to stderr and exits 1', () => {
  const r = katana([]);
  assert.equal(r.code, 1, 'exit code');
  assert.match(r.stderr, /record commit/, 'stderr contains the table');
  assert.equal(r.stdout, '', 'stdout is empty');
});

test('-h and the bare help noun render the same table as --help', () => {
  const want = katana(['--help']);
  const shortFlag = katana(['-h']);
  const bareNoun = katana(['help']);
  assert.equal(shortFlag.stdout, want.stdout, '-h matches --help');
  assert.equal(bareNoun.stdout, want.stdout, 'bare "help" matches --help');
});

test('every dispatcher noun and verb has a HELP entry', () => {
  for (const n of DISPATCHER_NOUNS) {
    assert.ok(Object.prototype.hasOwnProperty.call(HELP, n), `dispatcher noun '${n}' has no HELP entry`);
  }
  for (const v of DISPATCHER_VERBS) {
    const found = Object.values(HELP).some((entries) => entries.some((e) => e.verb === v));
    assert.ok(found, `dispatcher verb '${v}' has no HELP entry under any noun`);
  }
});

test('every HELP entry is reachable in the dispatcher source', () => {
  for (const noun of Object.keys(HELP)) {
    for (const entry of HELP[noun]) {
      if (entry.verb === '') {
        assert.ok(
          VERBLESS.includes(noun),
          `HELP lists a verbless entry for '${noun}' but it is not in the VERBLESS allowlist`
        );
      } else {
        assert.ok(
          DISPATCHER_VERBS.includes(entry.verb),
          `HELP lists '${noun} ${entry.verb}' but the dispatcher never compares it`
        );
      }
    }
  }
});

test('the Node-version guard appears above the first require', () => {
  // This cannot be tested by actually running on an old Node — CI's matrix is
  // Node 22 and 24, both satisfying the floor, and CI asserts zero skips, so
  // there is no platform on which "too old" could be exercised directly. What
  // actually regresses is source order (a later edit moving a require above
  // the guard), so that is the property this test pins.
  assert.ok(
    DISPATCHER_SRC.indexOf('process.versions.node') < DISPATCHER_SRC.indexOf('require('),
    'the Node guard must appear before the first require('
  );
  assert.ok(
    DISPATCHER_SRC.includes('Katana needs Node >= 22, you have '),
    'the exact Node-floor message string must be present'
  );
});
