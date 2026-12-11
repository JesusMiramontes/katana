/**
 * Record — the data-repo git gateway. This is the one module where git writes
 * into the private data repo (D-08). git runs only through core.execCmd with
 * array args and a fixed cwd resolved from .katana.local.json — never a shell
 * string and never a caller-supplied -C argument, so no workflow file ever has
 * to compose the private path into a command. Honest scope note: the read-only
 * git forms this replaces were already unprompted; what this verb buys is
 * determinism and data-repo confinement, not prompt removal.
 */

const fs = require('fs');
const path = require('path');
const paths = require('./paths.cjs');
const { error, output, execCmd, readJson, atomicWriteFileSync } = require('./core.cjs');

// ─── Multi-word flag parsing (mirrors katana-tools.cjs's parseMultiwordArg) ──

function parseMultiwordArg(args, flag) {
  const idx = args.indexOf(`--${flag}`);
  if (idx === -1) return null;
  const tokens = [];
  for (let i = idx + 1; i < args.length; i++) {
    if (args[i].startsWith('--')) break;
    tokens.push(args[i]);
  }
  return tokens.length > 0 ? tokens.join(' ') : null;
}

// ─── record commit --message "<text>" [--interview] ─────────────────────────

function cmdRecordCommit(args, raw) {
  const message = parseMultiwordArg(args, 'message');
  if (!message) {
    error('record commit requires --message "<text>"');
  }

  const repo = paths.dataRepo();

  const candidates = args.includes('--interview')
    ? ['practice', 'state']
    : ['practice', 'knowledge', 'state'];
  const staged = candidates.filter((d) => fs.existsSync(path.join(repo, d)));

  const addResult = execCmd('git', ['add', '--', ...staged], { cwd: repo });
  if (addResult.exitCode !== 0) {
    error('git add failed: ' + addResult.stderr);
  }

  const diffResult = execCmd('git', ['diff', '--cached', '--quiet'], { cwd: repo });
  if (diffResult.exitCode === 0) {
    output({ committed: false, reason: 'nothing to commit', staged: [], exit_code: 0 }, raw);
    return;
  }

  const commitResult = execCmd('git', ['commit', '-m', message], { cwd: repo });
  if (commitResult.exitCode !== 0) {
    error('git commit failed: ' + commitResult.stderr);
  }

  const shaResult = execCmd('git', ['rev-parse', 'HEAD'], { cwd: repo });
  if (shaResult.exitCode !== 0) {
    error('git rev-parse failed: ' + shaResult.stderr);
  }

  output({
    committed: true,
    commit_sha: shaResult.stdout,
    staged,
    message,
    exit_code: 0,
  }, raw);
}

// ─── record init ──────────────────────────────────────────────────────────

function cmdRecordInit(args, raw) {
  // paths.resolveDataRepo() now returns the candidate path even on failure,
  // so init needs the path even when the probe fails on exactly the two
  // invariants ("does not exist" and "is not a git repository") the two
  // lines below this guard exist to fix (mkdirSync, then git init) — no
  // second, independent re-resolution of the env var / local config here.
  const probe = paths.resolveDataRepo();
  if (!probe.ok && !/is not a git repository|does not exist or is not a directory/.test(probe.detail || '')) {
    error(probe.detail);
  }

  const dataRepoPath = probe.value;
  if (!dataRepoPath || typeof dataRepoPath !== 'string' || !path.isAbsolute(dataRepoPath)) {
    error('data_repo is not configured as an absolute path');
  }

  fs.mkdirSync(dataRepoPath, { recursive: true });

  if (fs.existsSync(path.join(dataRepoPath, '.git'))) {
    output({ initialized: false, reason: 'already a git repository', data_repo: dataRepoPath }, raw);
    return;
  }

  const initResult = execCmd('git', ['init'], { cwd: dataRepoPath });
  if (initResult.exitCode !== 0) {
    error('git init failed: ' + initResult.stderr);
  }

  const branchResult = execCmd('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: dataRepoPath });
  const defaultBranch = branchResult.exitCode === 0 ? branchResult.stdout : null;

  output({
    initialized: true,
    data_repo: dataRepoPath,
    default_branch: defaultBranch,
    exit_code: 0,
  }, raw);
}

// ─── record migrate <path> ────────────────────────────────────────────────

/**
 * Capture the three verification facts (D-04 step 3) for a repo: commit
 * count, HEAD sha, and working-tree status. A repo with zero commits (a
 * freshly `record init`'d one) has no HEAD — `rev-list --count HEAD` exits
 * non-zero in that case, which is a legal "no HEAD" state, not an error.
 */
function captureGitState(repoPath) {
  const countResult = execCmd('git', ['rev-list', '--count', 'HEAD'], { cwd: repoPath });
  const hasHead = countResult.exitCode === 0;
  const headResult = hasHead ? execCmd('git', ['rev-parse', 'HEAD'], { cwd: repoPath }) : null;
  const statusResult = execCmd('git', ['status', '--porcelain'], { cwd: repoPath });
  return {
    hasHead,
    count: hasHead ? countResult.stdout : null,
    head: hasHead && headResult.exitCode === 0 ? headResult.stdout : null,
    status: statusResult.stdout,
  };
}

/** Compare two captured git states; return the name of the first mismatch, or null. */
function compareGitState(a, b) {
  if (a.hasHead !== b.hasHead) return 'HEAD presence';
  if (a.hasHead) {
    if (a.count !== b.count) return 'commit count';
    if (a.head !== b.head) return 'HEAD sha';
  }
  if (a.status !== b.status) return 'working-tree status';
  return null;
}

/** path.parse(target).root === target, or target is (the realpath of) $HOME. */
function isRootOrHome(target) {
  if (path.parse(target).root === target) return true;
  const homedir = require('os').homedir();
  if (target === homedir) return true;
  let realHome = null;
  try { realHome = fs.realpathSync(homedir); } catch { /* homedir may not exist in sandboxes */ }
  if (realHome && target === realHome) return true;
  if (fs.existsSync(target)) {
    let realTarget = target;
    try { realTarget = fs.realpathSync(target); } catch { /* fall back to the unresolved path */ }
    if (realTarget === homedir || (realHome && realTarget === realHome)) return true;
  }
  return false;
}

/**
 * target === src, or target is nested inside src — fs.cpSync has no self-nesting guard.
 * The reverse nesting (target is an ancestor of src, e.g. migrating to the public repo
 * root) has no symmetric check here, but is backstopped by cmdRecordMigrate's
 * target-exists-and-is-not-empty guard immediately after this call: an ancestor
 * directory of an existing src can never itself be empty.
 */
function isInsideSource(target, src) {
  if (target === src || target.startsWith(src + path.sep)) return true;
  if (fs.existsSync(target) && fs.existsSync(src)) {
    let realTarget = target;
    let realSrc = src;
    try { realTarget = fs.realpathSync(target); } catch { /* fall back to the unresolved path */ }
    try { realSrc = fs.realpathSync(src); } catch { /* fall back to the unresolved path */ }
    if (realTarget === realSrc || realTarget.startsWith(realSrc + path.sep)) return true;
  }
  return false;
}

/**
 * record migrate <path> — copy the configured data dir, with its full git
 * history, to an external path; never delete the source. The safety shape
 * (D-04) is non-negotiable and runs in this exact order: refuse -> copy ->
 * verify -> rewrite config -> rename the source -> print (never run) the
 * remote-add command.
 */
function cmdRecordMigrate(args, raw) {
  const rawTarget = args[2];
  if (!rawTarget) {
    error('record migrate requires a target path: record migrate <path>');
  }
  const target = path.resolve(process.cwd(), rawTarget);

  // The source is needed for the containment check below even though its
  // own failure is reported last (mirroring record.cjs's existing pattern of
  // resolving the candidate path before deciding whether the probe failed).
  const probe = paths.resolveDataRepo();
  const src = probe.value;

  if (isRootOrHome(target)) {
    error('target must not be / or your home directory: ' + target);
  }
  if (isInsideSource(target, src)) {
    error('target must not live inside the data dir being migrated: ' + target);
  }
  if (fs.existsSync(target)) {
    if (!fs.statSync(target).isDirectory()) {
      error('target exists and is not a directory: ' + target);
    }
    if (fs.readdirSync(target).length > 0) {
      error('target exists and is not empty: ' + target);
    }
  }
  if (!probe.ok) {
    error(probe.detail);
  }

  // 0. Validate both JSON files migration will rewrite *before* the
  // irreversible copy below — readJson() exits hard on malformed JSON, and
  // doing that after fs.cpSync would leave an orphaned copy at target with
  // no cleanup, blocking a clean retry.
  const env = require('./env.cjs');
  const configPath = paths.localConfigPath();
  readJson(configPath, {});
  readJson(env.settingsLocalPath(), {});

  // 1. Record the source's pre-copy state.
  const srcState = captureGitState(src);

  // 2. Copy — fs.cpSync keeps dotfiles (including .git) and symlinks as
  // symlinks by default; never follow/expand a symlink while copying. No
  // `git` verb that creates a fresh checkout is used here: that would add an
  // origin remote and drop gitignored state/scratch/**.
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(src, target, { recursive: true });
  fs.rmSync(path.join(target, 'state', '.lock'), { force: true });

  // 3. Verify — a failed verification must not rename the source.
  const dstState = captureGitState(target);
  const mismatch = compareGitState(srcState, dstState);
  if (mismatch) {
    error(
      'migration verification failed: ' + mismatch + ' differs between ' + src + ' and ' +
      target + '; the source has NOT been renamed and is unchanged'
    );
  }

  // 4. Rewrite configuration — preserve every other key (notably java_target).
  const realTarget = fs.realpathSync(target);
  const cfg = readJson(configPath, {});
  cfg.data_repo = realTarget;
  atomicWriteFileSync(configPath, JSON.stringify(cfg, null, 2) + '\n');

  // Reuse the existing CLAUDE_SETTINGS_LOCAL_MISSING set-union writer so
  // pre-existing user rules survive.
  const settingsResult = env.writeSettingsLocalRules(realTarget);

  // 5. Rename the source — never delete.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const renamedSrc = src + '.migrated-' + stamp;
  fs.renameSync(src, renamedSrc);

  // 6. output() exactly once, last. next_command is printed, never executed.
  output({
    migrated: true,
    from: src,
    to: realTarget,
    backup: renamedSrc,
    commits: srcState.hasHead ? srcState.count : null,
    head: srcState.hasHead ? srcState.head : null,
    config_updated: configPath,
    settings_local_updated: settingsResult.target,
    next_command: 'git -C ' + realTarget + ' remote add origin <your-private-remote-url>',
    note: 'No remote was created and nothing was pushed. The source was renamed, not deleted.',
    exit_code: 0,
  }, raw);
}

module.exports = { cmdRecordCommit, cmdRecordInit, cmdRecordMigrate };
