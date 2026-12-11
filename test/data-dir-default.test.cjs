// Tests for paths.resolveDataRepo() — the unified resolver (ONB-01 / D-01).
//
// Precedence must stay KATANA_DATA_REPO -> .katana.local.json "data_repo" ->
// <repoRoot>/.katana-data, in that order, with the default strictly last:
// every other test in this suite drives the resolver through the env var
// seam, and a default that won first would silently redirect the whole
// suite into the repo's own .katana-data directory.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, katana, tempDataRepo } = require('./helpers.cjs');

test('with no KATANA_DATA_REPO and no .katana.local.json, resolveDataRepo() defaults to <repoRoot>/.katana-data', (t) => {
  // The real repo root has no .katana.local.json committed (it is gitignored),
  // so running with KATANA_DATA_REPO explicitly cleared exercises the true
  // default path against this checkout. A dev checkout with its own real
  // .katana.local.json (external data repo configured) can't safely drive
  // this path without touching that file, so skip rather than fail there.
  if (fs.existsSync(path.join(ROOT, '.katana.local.json'))) {
    t.skip('a real .katana.local.json exists in this checkout — run in a clean clone/CI to exercise the default path');
    return;
  }
  const env = { ...process.env };
  delete env.KATANA_DATA_REPO;
  const r = spawnSync('node', ['-e',
    "const p=require('./bin/lib/paths.cjs');" +
    "const r=p.resolveDataRepo();" +
    "if(!r.value.endsWith('/.katana-data')){console.error('got: '+r.value);process.exit(1);}" +
    "if(r.isDefault!==true){console.error('isDefault was not true');process.exit(1);}"
  ], { cwd: ROOT, env, encoding: 'utf8' });
  assert.equal(r.status, 0, `exit code: ${r.stderr}`);
});

test('KATANA_DATA_REPO wins over both the config file and the default, with isDefault false', () => {
  const dataRepo = tempDataRepo();
  const r = spawnSync('node', ['-e',
    "const p=require('./bin/lib/paths.cjs');" +
    "const r=p.resolveDataRepo();" +
    "if(r.value!==process.env.KATANA_DATA_REPO){console.error('value mismatch: '+r.value);process.exit(1);}" +
    "if(r.isDefault!==false){console.error('isDefault was not false');process.exit(1);}" +
    "if(r.ok!==true){console.error('ok was not true');process.exit(1);}"
  ], { cwd: ROOT, env: { ...process.env, KATANA_DATA_REPO: dataRepo }, encoding: 'utf8' });
  assert.equal(r.status, 0, `exit code: ${r.stderr}`);
});

test('env precedence survives through the CLI: paths --pick data_repo prints the env value', () => {
  const dataRepo = tempDataRepo();
  const r = katana(['paths', '--pick', 'data_repo'], { dataRepo });
  assert.equal(r.code, 0, `exit code: ${r.stderr}`);
  assert.equal(fs.realpathSync(r.stdout.trim()), fs.realpathSync(dataRepo));
});

test('a directory with no .git returns ok:false with a "is not a git repository" detail, and still returns the candidate path', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-nogit-'));
  try {
    const r = spawnSync('node', ['-e',
      "const p=require('./bin/lib/paths.cjs');" +
      "const r=p.resolveDataRepo();" +
      "process.stdout.write(JSON.stringify(r));"
    ], { cwd: ROOT, env: { ...process.env, KATANA_DATA_REPO: dir }, encoding: 'utf8' });
    assert.equal(r.status, 0, `exit code: ${r.stderr}`);
    const parsed = JSON.parse(r.stdout);
    assert.equal(parsed.ok, false);
    assert.match(parsed.detail, /is not a git repository/);
    assert.equal(parsed.value, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// / and $HOME both exist as directories but (almost certainly) have no .git
// at their root, so the .git-existence assertion fires first — this is the
// correct, intended check order: the /-and-$HOME refusal is a backstop for
// the case where / or $HOME *is* a git repository (e.g. a misconfigured
// KATANA_DATA_REPO pointing at a user's home dir that happens to be
// git-initialised), which these two tests exercise directly by seeding a
// throwaway .git there is not possible/safe — instead assert the refusal
// fires on the realistic path: a value that IS a git repo but resolves to
// $HOME or /, via a symlink. The git-repo-ness assertion covers the common
// case (no .git at /) and is asserted separately above.

test('a data_repo of / is refused (not a git repository, since / has no .git)', () => {
  const r = spawnSync('node', ['-e',
    "const p=require('./bin/lib/paths.cjs');" +
    "const r=p.resolveDataRepo();" +
    "process.stdout.write(JSON.stringify(r));"
  ], { cwd: ROOT, env: { ...process.env, KATANA_DATA_REPO: '/' }, encoding: 'utf8' });
  assert.equal(r.status, 0, `exit code: ${r.stderr}`);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.ok, false);
});

test('a data_repo of $HOME is refused (not a git repository, since $HOME has no .git)', () => {
  const r = spawnSync('node', ['-e',
    "const p=require('./bin/lib/paths.cjs');" +
    "const r=p.resolveDataRepo();" +
    "process.stdout.write(JSON.stringify(r));"
  ], { cwd: ROOT, env: { ...process.env, KATANA_DATA_REPO: os.homedir() }, encoding: 'utf8' });
  assert.equal(r.status, 0, `exit code: ${r.stderr}`);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.ok, false);
});

test('the $HOME refusal fires when the (git-initialised) data_repo IS $HOME', () => {
  // os.homedir() reads from process.env.HOME on POSIX, so pointing HOME at a
  // git-initialised temp dir and KATANA_DATA_REPO at that same dir makes
  // realValue === realHome inside resolveDataRepo() — the actual branch the
  // acceptance criteria require, past the earlier .git-existence check.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-fakehome-'));
  try {
    spawnSync('git', ['init', '-q', dir]);
    const r = spawnSync('node', ['-e',
      "const p=require('./bin/lib/paths.cjs');" +
      "const r=p.resolveDataRepo();" +
      "process.stdout.write(JSON.stringify(r));"
    ], { cwd: ROOT, env: { ...process.env, KATANA_DATA_REPO: dir, HOME: dir }, encoding: 'utf8' });
    assert.equal(r.status, 0, `exit code: ${r.stderr}`);
    const parsed = JSON.parse(r.stdout);
    assert.equal(parsed.ok, false);
    assert.match(parsed.detail, /must not be \/ or your home directory/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a data_repo inside the public repo (the new default shape) is accepted', () => {
  const nested = fs.mkdtempSync(path.join(ROOT, '.katana-data-test-'));
  try {
    spawnSync('git', ['init', '-q', nested]);
    spawnSync('git', ['-C', nested, 'config', 'user.name', 'Katana Test']);
    spawnSync('git', ['-C', nested, 'config', 'user.email', 'test@example.invalid']);
    const r = spawnSync('node', ['-e',
      "const p=require('./bin/lib/paths.cjs');" +
      "const r=p.resolveDataRepo();" +
      "process.stdout.write(JSON.stringify(r));"
    ], { cwd: ROOT, env: { ...process.env, KATANA_DATA_REPO: nested }, encoding: 'utf8' });
    assert.equal(r.status, 0, `exit code: ${r.stderr}`);
    const parsed = JSON.parse(r.stdout);
    assert.equal(parsed.ok, true, `unexpected rejection: ${parsed.detail}`);
  } finally {
    fs.rmSync(nested, { recursive: true, force: true });
  }
});

test('paths show, env doctor and record init agree about the data dir on a fresh clone shape', () => {
  // Simulate "fresh clone" by pointing KATANA_DATA_REPO at a brand-new, empty
  // directory (no .git yet) — the same shape a fresh clone's computed default
  // would have before anything bootstraps it.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-fresh-'));
  try {
    const initResult = katana(['record', 'init'], { dataRepo: dir });
    assert.equal(initResult.code, 0, `record init exit code: ${initResult.stderr}`);
    assert.equal(initResult.json.initialized, true, 'record init should have git-initialised the dir');
    assert.equal(fs.existsSync(path.join(dir, '.git')), true);

    const pathsResult = katana(['paths', 'show'], { dataRepo: dir });
    assert.equal(pathsResult.code, 0, `paths show exit code: ${pathsResult.stderr}`);
    assert.equal(fs.realpathSync(pathsResult.json.data_repo), fs.realpathSync(dir));

    const doctorResult = katana(['env', 'doctor'], { dataRepo: dir });
    assert.equal(doctorResult.code, 0, `env doctor exit code: ${doctorResult.stderr}`);
    const blockerIds = doctorResult.json.findings.filter((f) => f.severity === 'blocker').map((f) => f.id);
    assert.ok(
      !blockerIds.includes('DATA_REPO_INVALID') && !blockerIds.includes('DATA_REPO_UNCONFIGURED'),
      `env doctor still reports a data-repo blocker after record init: ${JSON.stringify(blockerIds)}`
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
