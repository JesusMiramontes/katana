// Tests for `record migrate <path>` (D-04, plan 07-04).
//
// House Rule 1: this suite must never touch the real, gitignored
// .katana.local.json or .claude/settings.local.json. Every invocation sets
// KATANA_LOCAL_CONFIG_PATH and KATANA_SETTINGS_LOCAL_PATH into temp files —
// the former mirrors the existing KATANA_SETTINGS_LOCAL_PATH/KATANA_DATA_REPO
// seams, added alongside the migrate verb in bin/lib/paths.cjs.

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, tempDataRepo } = require('./helpers.cjs');

const tempArtifacts = [];

function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempArtifacts.push(dir);
  return dir;
}

function tempLocalConfigPath() {
  const dir = tempDir('katana-localconfig-');
  return path.join(dir, '.katana.local.json');
}

function tempSettingsPath() {
  const dir = tempDir('katana-settingslocal-');
  return path.join(dir, 'settings.local.json');
}

/**
 * Drives the real binary, mirroring test/helpers.cjs's katana() but with the
 * two extra config-redirect env vars migrate needs. KATANA_DATA_REPO is set
 * only when dataRepo is provided — the missing-argument and refusal tests
 * that run with no data repo configured would otherwise error on an
 * unrelated DATA_REPO_INVALID before ever reaching the argument check.
 */
function runMigrate(args, { dataRepo, configPath, settingsPath } = {}) {
  const env = {
    ...process.env,
    KATANA_LOCAL_CONFIG_PATH: configPath || tempLocalConfigPath(),
    KATANA_SETTINGS_LOCAL_PATH: settingsPath || tempSettingsPath(),
  };
  if (dataRepo) env.KATANA_DATA_REPO = dataRepo;
  const r = spawnSync('node', [path.join(ROOT, 'bin', 'katana-tools.cjs'), 'record', 'migrate', ...args], {
    cwd: ROOT, env, encoding: 'utf8',
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (_) { /* not JSON */ }
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

/** A source data repo with two real, invented-content commits — so the
 * history-preserved assertion is non-vacuous. */
function tempSourceWithHistory() {
  const dir = tempDataRepo();
  fs.writeFileSync(path.join(dir, 'first.txt'), 'first commit content');
  spawnSync('git', ['-C', dir, 'add', 'first.txt']);
  spawnSync('git', ['-C', dir, 'commit', '-q', '-m', 'first commit']);
  fs.writeFileSync(path.join(dir, 'second.txt'), 'second commit content');
  spawnSync('git', ['-C', dir, 'add', 'second.txt']);
  spawnSync('git', ['-C', dir, 'commit', '-q', '-m', 'second commit']);
  return dir;
}

function emptyTargetPath() {
  const parent = tempDir('katana-migrate-target-');
  return path.join(parent, 'target-repo');
}

after(() => {
  for (const dir of tempArtifacts) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('record migrate preserves the commit count and HEAD', () => {
  const src = tempSourceWithHistory();
  const countBefore = spawnSync('git', ['-C', src, 'rev-list', '--count', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const headBefore = spawnSync('git', ['-C', src, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  assert.equal(countBefore, '2', 'source has exactly two commits before migration');

  const target = emptyTargetPath();
  const r = runMigrate([target], { dataRepo: src });
  assert.equal(r.code, 0, `exit code: ${r.stderr}`);
  assert.equal(r.json.migrated, true, 'migrated flag');

  const countAfter = spawnSync('git', ['-C', target, 'rev-list', '--count', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const headAfter = spawnSync('git', ['-C', target, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  assert.equal(countAfter, countBefore, 'commit count preserved');
  assert.equal(headAfter, headBefore, 'HEAD sha preserved');
});

test('record migrate keeps the source as a renamed backup and never deletes it', () => {
  const src = tempSourceWithHistory();
  const target = emptyTargetPath();
  const r = runMigrate([target], { dataRepo: src });
  assert.equal(r.code, 0, `exit code: ${r.stderr}`);

  assert.equal(fs.existsSync(src), false, 'original source path no longer exists');
  const parent = path.dirname(src);
  const siblings = fs.readdirSync(parent);
  const backupName = siblings.find((name) => name.startsWith(path.basename(src) + '.migrated-'));
  assert.ok(backupName, 'a sibling matching .migrated-<timestamp> exists: ' + siblings.join(', '));
  const backupPath = path.join(parent, backupName);
  assert.equal(fs.existsSync(path.join(backupPath, '.git')), true, 'the backup still contains .git');
});

test('record migrate refuses a target that exists and is non-empty', () => {
  const src = tempSourceWithHistory();
  const target = emptyTargetPath();
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'existing-file.txt'), 'already here');

  const r = runMigrate([target], { dataRepo: src });
  assert.notEqual(r.code, 0, 'exit code');
  assert.match(r.stderr, /not empty/, 'stderr mentions the target is not empty');
  assert.equal(fs.existsSync(src), true, 'source is still at its original path');
  assert.equal(fs.existsSync(path.join(src, '.git')), true, "source's .git is intact");
});

test('record migrate creates no remote and pushes nothing', () => {
  const src = tempSourceWithHistory();
  const target = emptyTargetPath();
  const r = runMigrate([target], { dataRepo: src });
  assert.equal(r.code, 0, `exit code: ${r.stderr}`);

  const remoteResult = spawnSync('git', ['-C', target, 'remote'], { encoding: 'utf8' });
  assert.equal(remoteResult.stdout.trim(), '', 'git remote in the target prints empty output');
  assert.match(r.json.next_command, /remote add origin/, "the JSON next_command field contains 'remote add origin'");
});

test('record migrate refuses a target inside the data dir being migrated', () => {
  const src = tempSourceWithHistory();
  const target = path.join(src, 'nested-target');

  const r = runMigrate([target], { dataRepo: src });
  assert.notEqual(r.code, 0, 'exit code');
  assert.match(r.stderr, /inside/, 'stderr mentions the target is inside the source');
});
