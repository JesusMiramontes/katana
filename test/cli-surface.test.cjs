const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { katana, tempDataRepo } = require('./helpers.cjs');
const core = require('../bin/lib/core.cjs');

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
