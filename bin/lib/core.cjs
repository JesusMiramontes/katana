/**
 * Core — Shared utilities for katana-tools: crash-safe writes, a file lock,
 * bounded stdout output, child-process spawning, and input validation.
 *
 * These mechanisms are copied essentially verbatim from GSD's bin/lib/core.cjs,
 * including their explanatory comments — those comments record why the obvious
 * simpler version is wrong. See THIRD_PARTY_NOTICES.md for the upstream MIT
 * notice and what exactly was taken.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// ─── Exit-time lock cleanup ───────────────────────────────────────────────────

// Track all state .lock files held by this process so they can be removed on exit.
// process.on('exit') fires even on process.exit(1), unlike try/finally which is
// skipped when error() calls process.exit(1) inside a locked region.
const _heldLocks = new Set();
process.on('exit', () => {
  for (const lockPath of _heldLocks) {
    try { fs.unlinkSync(lockPath); } catch { /* already gone */ }
  }
});

// ─── Output helpers ───────────────────────────────────────────────────────────

/**
 * Dedicated katana temp directory: path.join(os.tmpdir(), 'katana').
 * Created on first use. Keeps katana temp files isolated from the system
 * temp directory so reap scans only katana files.
 */
const KATANA_TEMP_DIR = path.join(require('os').tmpdir(), 'katana');

function ensureKatanaTempDir() {
  fs.mkdirSync(KATANA_TEMP_DIR, { recursive: true });
}

function reapStaleTempFiles(prefix = 'katana-', { maxAgeMs = 5 * 60 * 1000 } = {}) {
  try {
    ensureKatanaTempDir();
    const now = Date.now();
    const entries = fs.readdirSync(KATANA_TEMP_DIR);
    for (const entry of entries) {
      if (!entry.startsWith(prefix)) continue;
      const fullPath = path.join(KATANA_TEMP_DIR, entry);
      try {
        const stat = fs.statSync(fullPath);
        if (now - stat.mtimeMs > maxAgeMs) {
          fs.unlinkSync(fullPath);
        }
      } catch {
        // File may have been removed between readdir and stat — ignore
      }
    }
  } catch {
    // Non-critical — don't let cleanup failures break output
  }
}

// ─── --pick projection ──────────────────────────────────────────────────────

/**
 * Apply a dot-path projection to a result object, for --pick. Moved here
 * unchanged from bin/katana-tools.cjs (where it was dead code — defined,
 * never called) so output(), the one funnel every leaf already goes
 * through, can apply it once rather than teaching every leaf or every later
 * plan's <verify> block to parse JSON with `node -e`.
 */
function pickPath(result, dotPath) {
  const keys = dotPath.split('.');
  let current = result;
  for (const key of keys) {
    if (current === undefined || current === null) return undefined;
    current = current[key];
  }
  return current;
}

// Module-local — not exported. Set once per CLI invocation via setPick();
// output() is the only reader.
let pick = null;

/** Set the --pick dot-path for this invocation. Call at most once, from main(). */
function setPick(dotPath) {
  pick = dotPath;
}

function output(result, raw, rawValue) {
  let data;
  if (raw && rawValue !== undefined) {
    data = String(rawValue);
  } else if (pick !== null) {
    const picked = pickPath(result, pick);
    // "Unresolvable" means exactly `value === undefined`, and nothing else.
    // `false`, `0`, `''` and `null` are all *resolved* values that must
    // print normally with exit code 0 — nine acceptance criteria across
    // later workflows do `test "$(... --pick governed)" = "false"`. A looser
    // truthiness check, or one that also treats a resolved `null` as
    // unresolvable, breaks every one of them by printing nothing and
    // exiting 1 where `false` was the right answer. Do not loosen this check.
    if (picked === undefined) {
      data = '';
      process.exitCode = 1;
    } else if (typeof picked === 'object' && picked !== null) {
      data = JSON.stringify(picked, null, 2);
    } else {
      data = String(picked);
    }
  } else {
    const json = JSON.stringify(result, null, 2);
    // Large payloads exceed Claude Code's Bash tool buffer (~50KB).
    // Write to tmpfile and output the path prefixed with @file: so callers can detect it.
    if (json.length > 50000) {
      reapStaleTempFiles();
      ensureKatanaTempDir();
      const tmpPath = path.join(KATANA_TEMP_DIR, `katana-${Date.now()}.json`);
      fs.writeFileSync(tmpPath, json, 'utf-8');
      data = '@file:' + tmpPath;
    } else {
      data = json;
    }
  }
  // process.stdout.write() is async when stdout is a pipe — process.exit()
  // can tear down the process before the reader consumes the buffer.
  // fs.writeSync(1, ...) blocks until the kernel accepts the bytes, and
  // skipping process.exit() lets the event loop drain naturally.
  fs.writeSync(1, data);
}

function error(message) {
  fs.writeSync(2, 'Error: ' + message + '\n');
  process.exit(1);
}

// ─── Crash-safety primitives ──────────────────────────────────────────────────

function atomicWriteFileSync(filePath, content, encoding = 'utf-8') {
  const tmpPath = filePath + '.tmp.' + process.pid;
  try {
    fs.writeFileSync(tmpPath, content, encoding);
    fs.renameSync(tmpPath, filePath);
  } catch (renameErr) {
    // Clean up the temp file if rename failed, then fall back to direct write.
    try { fs.unlinkSync(tmpPath); } catch { /* already gone or never created */ }
    fs.writeFileSync(filePath, content, encoding);
  }
}

/**
 * Acquire a file-based lock under stateDir for state writes.
 * Prevents concurrent katana-tools invocations from corrupting shared state files.
 * Lock is auto-released after the callback completes.
 */
function withStateLock(stateDir, fn) {
  const lockPath = path.join(stateDir, '.lock');
  const lockTimeout = 10000; // 10 seconds
  const start = Date.now();

  // Ensure stateDir exists
  try { fs.mkdirSync(stateDir, { recursive: true }); } catch { /* ok */ }

  while (Date.now() - start < lockTimeout) {
    try {
      // Atomic create — fails if file exists
      fs.writeFileSync(lockPath, JSON.stringify({
        pid: process.pid,
        stateDir,
        acquired: new Date().toISOString(),
      }), { flag: 'wx' });

      // Register for exit-time cleanup so process.exit(1) inside a locked region
      // cannot leave a stale lock file.
      _heldLocks.add(lockPath);

      // Lock acquired — run the function
      try {
        return fn();
      } finally {
        _heldLocks.delete(lockPath);
        try { fs.unlinkSync(lockPath); } catch { /* already released */ }
      }
    } catch (err) {
      if (err.code === 'EEXIST') {
        // Lock exists — check if stale (>30s old)
        try {
          const stat = fs.statSync(lockPath);
          if (Date.now() - stat.mtimeMs > 30000) {
            fs.unlinkSync(lockPath);
            continue; // retry
          }
        } catch { continue; }

        // Wait and retry (cross-platform, no shell dependency)
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
        continue;
      }
      throw err;
    }
  }
  // Timeout — force acquire (stale lock recovery)
  try { fs.unlinkSync(lockPath); } catch { /* ok */ }
  return fn();
}

// ─── Child-process helper ─────────────────────────────────────────────────────

/**
 * Spawn a child process with array args only — never a shell string. This is
 * the shell-injection mitigation for every slug that reaches mvn, git, or
 * /usr/libexec/java_home. Do not enable a shell for spawning and do not accept a shell option.
 */
function execCmd(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { stdio: 'pipe', encoding: 'utf-8', ...opts });
  return {
    exitCode: result.status ?? 1,
    stdout: (result.stdout ?? '').toString().trim(),
    stderr: (result.stderr ?? '').toString().trim(),
    // signal and timedOut exist because a spawnSync({timeout}) kill sets
    // status: null, signal: <killSignal> and error.code: 'ETIMEDOUT', and
    // nothing else in this return object distinguishes that from an
    // ordinary non-zero exit.
    signal: result.signal ?? null,
    timedOut: result.error !== undefined && result.error !== null && result.error.code === 'ETIMEDOUT',
  };
}

// ─── Validation helpers ───────────────────────────────────────────────────────

/**
 * Validate a value destined to become a path segment (problem slug, pattern name,
 * list name). This is the path-traversal mitigation: reject anything not matching
 * the slug shape, and additionally reject '..', '/', '\', or a NUL byte even if
 * they happened to pass the regex on some platform-specific normalization.
 */
function assertSlug(value, label) {
  if (
    typeof value !== 'string' ||
    !/^[a-z0-9][a-z0-9-]*$/.test(value) ||
    value.includes('..') ||
    value.includes('/') ||
    value.includes('\\') ||
    value.includes('\0')
  ) {
    error(label + ' must be lowercase alphanumeric with hyphens only (got: ' + JSON.stringify(value) + ')');
  }
  return value;
}

/** Validate a value against a fixed set of allowed strings (event vocabulary, verdicts, etc). */
function assertEnum(value, allowed, label) {
  if (!allowed.includes(value)) {
    error(label + ' must be one of: ' + allowed.join(', ') + ' (got: ' + JSON.stringify(value) + ')');
  }
  return value;
}

/** Parse JSON from filePath, or return fallback if the file does not exist. */
function readJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch (err) {
    error('Failed to parse JSON at ' + filePath + ': ' + err.message);
  }
}

module.exports = {
  atomicWriteFileSync,
  withStateLock,
  output,
  error,
  execCmd,
  assertSlug,
  assertEnum,
  readJson,
  setPick,
  KATANA_TEMP_DIR,
  ensureKatanaTempDir,
};
