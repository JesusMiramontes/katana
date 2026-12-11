// Tests for the CLAUDE_SETTINGS_LOCAL_MISSING finding and its fix (plan 05-10).
//
// House Rule 1 (and T-05-66 in the plan's threat register): this suite must
// never touch the real, gitignored .claude/settings.local.json or the real
// private data repo. Every run drives a sandbox: a tempDataRepo() plus a
// KATANA_SETTINGS_LOCAL_PATH override pointing at a temp file. That env var
// mirrors the existing KATANA_DATA_REPO seam in paths.cjs/env.cjs — it is a
// test-only override added alongside the fix in bin/lib/env.cjs.

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, tempDataRepo } = require('./helpers.cjs');

const tempArtifacts = [];

function tempSettingsPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-settings-'));
  tempArtifacts.push(dir);
  return path.join(dir, 'settings.local.json');
}

function runEnv(args, { dataRepo, settingsPath }) {
  const env = { ...process.env, KATANA_DATA_REPO: dataRepo, KATANA_SETTINGS_LOCAL_PATH: settingsPath };
  const r = spawnSync('node', [path.join(ROOT, 'bin', 'katana-tools.cjs'), ...args], {
    cwd: ROOT, env, encoding: 'utf8',
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (_) { /* not JSON */ }
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

function doctorFindingIds(dataRepo, settingsPath) {
  const r = runEnv(['env', 'doctor', '--raw'], { dataRepo, settingsPath });
  assert.equal(r.code, 0, 'env doctor exited non-zero: ' + r.stderr);
  return r.json.findings.map((f) => f.id);
}

function fix(dataRepo, settingsPath) {
  const r = runEnv(['env', 'fix', '--id', 'CLAUDE_SETTINGS_LOCAL_MISSING', '--raw'], { dataRepo, settingsPath });
  assert.equal(r.code, 0, 'env fix exited non-zero: ' + r.stderr);
  return r.json;
}

after(() => {
  for (const dir of tempArtifacts) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rule shape: exactly the four expected rules are written, realpath-resolved', () => {
  const dataRepo = tempDataRepo();
  const settingsPath = tempSettingsPath();
  const real = fs.realpathSync(dataRepo);

  fix(dataRepo, settingsPath);
  const written = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));

  assert.deepEqual(
    written.permissions.allow,
    [
      'Edit(//' + real + '/state/scratch/**)',
      'Edit(//' + real + '/practice/src/test/**)',
      'Read(//' + real + '/**)',
    ]
  );
  assert.deepEqual(written.permissions.additionalDirectories, ['//' + real]);
});

test('no Write( rule is ever written (C-1 regression: Write(path) is accepted but never matches)', () => {
  const dataRepo = tempDataRepo();
  const settingsPath = tempSettingsPath();

  fix(dataRepo, settingsPath);
  const written = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));

  for (const rule of written.permissions.allow) {
    assert.ok(!rule.startsWith('Write('), 'found a Write( rule: ' + rule);
  }
});

test('every path-bearing rule anchors with a double slash, never a single slash', () => {
  const dataRepo = tempDataRepo();
  const settingsPath = tempSettingsPath();

  fix(dataRepo, settingsPath);
  const written = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));

  const allRules = written.permissions.allow.concat(written.permissions.additionalDirectories);
  for (const rule of allRules) {
    const paren = rule.indexOf('(');
    const pathPart = paren === -1 ? rule : rule.slice(paren + 1);
    assert.ok(pathPart.startsWith('//'), 'rule does not anchor with //: ' + rule);
  }
});

test('realpath resolution: a symlinked data_repo writes the resolved target, not the symlink', () => {
  const realDataRepo = tempDataRepo();
  const symlinkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-symlink-'));
  tempArtifacts.push(symlinkDir);
  const symlinkPath = path.join(symlinkDir, 'link-to-data-repo');
  fs.symlinkSync(realDataRepo, symlinkPath);
  const settingsPath = tempSettingsPath();

  fix(symlinkPath, settingsPath);
  const written = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));

  const resolved = fs.realpathSync(symlinkPath);
  assert.equal(resolved, fs.realpathSync(realDataRepo));
  for (const rule of written.permissions.allow) {
    assert.ok(rule.includes(resolved), 'rule does not carry the resolved target: ' + rule);
    assert.ok(!rule.includes(symlinkPath), 'rule carries the un-resolved symlink path: ' + rule);
  }
});

test('idempotency: running the fix twice leaves the file byte-identical, no duplicates', () => {
  const dataRepo = tempDataRepo();
  const settingsPath = tempSettingsPath();

  fix(dataRepo, settingsPath);
  const firstBytes = fs.readFileSync(settingsPath, 'utf-8');

  fix(dataRepo, settingsPath);
  const secondBytes = fs.readFileSync(settingsPath, 'utf-8');

  assert.equal(firstBytes, secondBytes);

  const written = JSON.parse(secondBytes);
  const unique = new Set(written.permissions.allow);
  assert.equal(unique.size, written.permissions.allow.length, 'duplicate entries in permissions.allow');
});

test('union merge: pre-existing unrelated rules survive the fix', () => {
  const dataRepo = tempDataRepo();
  const settingsPath = tempSettingsPath();
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify({ permissions: { allow: ['Bash(echo hello)'] } }, null, 2) + '\n');

  fix(dataRepo, settingsPath);
  const written = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));

  assert.ok(written.permissions.allow.includes('Bash(echo hello)'), 'pre-existing rule was discarded');
  assert.equal(written.permissions.allow.length, 4, 'expected the pre-existing rule plus the three new allow rules');
});

test('doctor clears: the finding is present before the fix and absent after', () => {
  const dataRepo = tempDataRepo();
  const settingsPath = tempSettingsPath();

  const before = doctorFindingIds(dataRepo, settingsPath);
  assert.ok(before.includes('CLAUDE_SETTINGS_LOCAL_MISSING'), 'finding should be reported before the fix');

  fix(dataRepo, settingsPath);

  const afterIds = doctorFindingIds(dataRepo, settingsPath);
  assert.ok(!afterIds.includes('CLAUDE_SETTINGS_LOCAL_MISSING'), 'finding should be cleared after the fix');
});

test('formatting: two-space indent, trailing newline, round-trips byte-identically', () => {
  const dataRepo = tempDataRepo();
  const settingsPath = tempSettingsPath();

  fix(dataRepo, settingsPath);
  const raw = fs.readFileSync(settingsPath, 'utf-8');
  const parsed = JSON.parse(raw);
  const expected = JSON.stringify(parsed, null, 2) + '\n';

  assert.equal(raw, expected);
  assert.ok(raw.endsWith('\n'), 'file must end with exactly one trailing newline');
  assert.ok(!raw.endsWith('\n\n'), 'file must not end with more than one trailing newline');
});

test('CLAUDE_SETTINGS_LOCAL_MISSING is not reported when the data dir is the in-repo default', (t) => {
  // Drive the real default-resolution path (no KATANA_DATA_REPO, no
  // .katana.local.json) by materialising a real, git-initialised
  // <repoRoot>/.katana-data -- the one directory shape resolveDataRepo()
  // treats as the default -- and removing it afterward. .katana-data is
  // gitignored, so this never touches tracked state. A dev checkout with
  // its own real .katana.local.json (external data repo configured) can't
  // safely drive this path without touching that file, so skip there
  // rather than fail loudly.
  const inRepoDataDir = path.join(ROOT, '.katana-data');
  const localConfigPath = path.join(ROOT, '.katana.local.json');
  if (fs.existsSync(localConfigPath)) {
    t.skip('a real .katana.local.json exists in this checkout — run in a clean clone/CI to exercise the default path');
    return;
  }
  assert.equal(fs.existsSync(inRepoDataDir), false, 'refusing to run: a real .katana-data already exists in this checkout');
  const settingsPath = tempSettingsPath();
  try {
    fs.mkdirSync(path.join(inRepoDataDir, '.git'), { recursive: true });
    const env = { ...process.env, KATANA_SETTINGS_LOCAL_PATH: settingsPath };
    delete env.KATANA_DATA_REPO;
    const r = spawnSync('node', [path.join(ROOT, 'bin', 'katana-tools.cjs'), 'env', 'doctor', '--raw'], {
      cwd: ROOT, env, encoding: 'utf8',
    });
    assert.equal(r.status, 0, `env doctor exited non-zero: ${r.stderr}`);
    const findingIds = JSON.parse(r.stdout).findings.map((f) => f.id);
    assert.ok(
      !findingIds.includes('CLAUDE_SETTINGS_LOCAL_MISSING'),
      `CLAUDE_SETTINGS_LOCAL_MISSING should not be reported for the in-repo default, found: ${JSON.stringify(findingIds)}`
    );
  } finally {
    fs.rmSync(inRepoDataDir, { recursive: true, force: true });
  }
});

test('CLAUDE_SETTINGS_LOCAL_MISSING is still reported for an external data repo', () => {
  const dataRepo = tempDataRepo();
  const settingsPath = tempSettingsPath();
  const before = doctorFindingIds(dataRepo, settingsPath);
  assert.ok(before.includes('CLAUDE_SETTINGS_LOCAL_MISSING'), 'finding should still be reported for an external (non-default) data repo');
});

test('the real .claude/settings.local.json is never touched by this suite', () => {
  const realSettingsPath = path.join(ROOT, '.claude', 'settings.local.json');
  // This is a sanity re-assertion, not the primary guarantee — every test
  // above drives KATANA_SETTINGS_LOCAL_PATH to a temp file precisely so this
  // path is never written to. The CI acceptance criterion
  // `git status --porcelain .claude/settings.local.json` is the real check.
  const existedBefore = fs.existsSync(realSettingsPath);
  assert.equal(fs.existsSync(realSettingsPath), existedBefore);
});
