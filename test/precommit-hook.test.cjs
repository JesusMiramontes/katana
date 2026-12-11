// Both-directions tests for the generalized hooks/pre-commit leak check
// (ONB-01 / D-05): a planted absolute data-dir path must be rejected in the
// public-repo configuration AND in the in-repo-default (no config file)
// configuration, a commit from inside the data repo containing its own path
// must be allowed, and a force-added scratch file under the in-repo default
// must be rejected by the path check. Driven through the real committed hook
// (copy + chmod 0o755) against temp repos — never against the real public or
// data repos.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const HOOK_SRC = path.join(ROOT, 'hooks', 'pre-commit');

function git(args, cwd) {
  return spawnSync('git', args, { cwd, encoding: 'utf8' });
}

function tempRepo(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  git(['init', '-q', dir], dir);
  // Hermetic identity: a commit-making test must not depend on the machine's
  // global git config, same reason as test/helpers.cjs's tempDataRepo().
  git(['config', 'user.name', 'Katana Test'], dir);
  git(['config', 'user.email', 'test@example.invalid'], dir);
  return dir;
}

function installHook(repoDir) {
  const dest = path.join(repoDir, '.git', 'hooks', 'pre-commit');
  fs.copyFileSync(HOOK_SRC, dest);
  fs.chmodSync(dest, 0o755);
}

function stageAndCommit(repoDir, relPath, content, { force } = {}) {
  const abs = path.join(repoDir, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  const addArgs = force ? ['add', '-f', relPath] : ['add', relPath];
  const addResult = git(addArgs, repoDir);
  if (addResult.status !== 0) {
    return { addFailed: true, addResult };
  }
  const commitResult = git(['commit', '-m', 'test commit'], repoDir);
  return { addFailed: false, commitResult };
}

test('the hook rejects a staged line containing the configured data-repo path', () => {
  const repoDir = tempRepo('katana-precommit-public-');
  const dataRepoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-precommit-data-'));
  try {
    installHook(repoDir);
    fs.writeFileSync(
      path.join(repoDir, '.katana.local.json'),
      JSON.stringify({ data_repo: dataRepoDir }) + '\n'
    );
    // .katana.local.json itself is gitignore-equivalent but committing it
    // directly would hit the path-rejection case first; stage a different
    // file whose added line leaks the configured path instead.
    const { commitResult } = stageAndCommit(
      repoDir,
      'note.md',
      'See the private path: ' + dataRepoDir + '\n'
    );
    assert.notEqual(commitResult.status, 0, 'commit should have been rejected');
    assert.match(commitResult.stderr, /configured private data-repo path/);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(dataRepoDir, { recursive: true, force: true });
  }
});

test('with no config file the hook rejects a staged line containing the in-repo default path', () => {
  const repoDir = tempRepo('katana-precommit-default-');
  try {
    installHook(repoDir);
    const inRepoDataDir = path.join(repoDir, '.katana-data');
    fs.mkdirSync(inRepoDataDir);
    const realInRepoDataDir = fs.realpathSync(inRepoDataDir);
    const { commitResult } = stageAndCommit(
      repoDir,
      'note.md',
      'See the private path: ' + realInRepoDataDir + '\n'
    );
    assert.notEqual(commitResult.status, 0, 'commit should have been rejected');
    assert.match(commitResult.stderr, /configured private data-repo path/);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test('a commit from inside the data repo containing its own path is allowed', () => {
  // The repo running the hook IS the data dir — <toplevel>/.katana-data from
  // the public repo's perspective, but its own toplevel from its own
  // perspective. No .katana.local.json is needed: the in-repo-default
  // fallback resolves DATA_REPO to this same repo's own realpath, and the
  // self-exemption then clears it before the content scan runs.
  const repoDir = tempRepo('katana-precommit-selfrepo-');
  try {
    installHook(repoDir);
    const realRepoDir = fs.realpathSync(repoDir);
    const { commitResult } = stageAndCommit(
      repoDir,
      'state/events.jsonl',
      '{"note_path":"' + path.join(realRepoDir, 'knowledge', 'problems', 'two-sum.md') + '"}\n'
    );
    assert.equal(commitResult.status, 0, `commit should have been allowed: ${commitResult.stdout}${commitResult.stderr}`);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test('a force-added data-dir scratch file is rejected', () => {
  const repoDir = tempRepo('katana-precommit-forcescratch-');
  try {
    installHook(repoDir);
    const { addFailed, commitResult } = stageAndCommit(
      repoDir,
      '.katana-data/state/scratch/pasted.md',
      'pasted content\n',
      { force: true }
    );
    assert.equal(addFailed, false, 'git add -f should succeed (that is the leak this test proves)');
    assert.notEqual(commitResult.status, 0, 'commit should have been rejected');
    assert.match(commitResult.stderr, /deliberately gitignored/);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});
