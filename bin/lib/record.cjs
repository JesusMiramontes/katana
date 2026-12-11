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
const { error, output, execCmd } = require('./core.cjs');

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
  // so init needs the path even when the probe fails on exactly the one
  // invariant ("is a git repository") it exists to fix — no second,
  // independent re-resolution of the env var / local config here.
  const probe = paths.resolveDataRepo();
  if (!probe.ok && !/is not a git repository/.test(probe.detail || '')) {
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

module.exports = { cmdRecordCommit, cmdRecordInit };
