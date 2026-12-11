/**
 * Read-file — reads back a payload that katana-tools itself spilled to disk
 * (D-09). Confined to KATANA_TEMP_DIR via paths.resolveUnder, which realpaths
 * the base and rejects traversal; anything else is refused by name. This is a
 * determinism and scoping contract, not an enforcement boundary: `cat` is in
 * Claude Code's built-in read-only command set and runs unprompted regardless.
 * The enforcement boundary is .claude/settings.json's deny list and
 * blockReadsOutsideWorkingDirectories.
 */

const fs = require('fs');
const path = require('path');
const paths = require('./paths.cjs');
const { error, KATANA_TEMP_DIR, ensureKatanaTempDir } = require('./core.cjs');

function cmdReadFile(args, raw) {
  const target = args[1];
  if (!target) {
    error('Usage: katana-tools read-file <path>');
  }

  if (target.includes('\0')) {
    error('read-file: path contains a NUL byte');
  }

  // resolveUnder calls fs.realpathSync(baseDir) and throws if the base does
  // not exist, which is a confusing failure on a machine that has never
  // spilled — ensure it exists first.
  ensureKatanaTempDir();

  const rel = path.relative(KATANA_TEMP_DIR, path.resolve(target));
  const resolved = paths.resolveUnder(KATANA_TEMP_DIR, rel);

  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    error('read-file: not a readable file inside the katana spill directory');
  }

  // Do not route through core's bounded-stdout helper — it re-checks the
  // 50 KB threshold and would spill a large payload into a *new* @file:
  // pointer, looping the caller. Write with the same blocking primitive that
  // helper itself ends on, for the same documented reason: a pipe-backed
  // process.stdout.write is async and can be torn down before the reader
  // drains.
  fs.writeSync(1, fs.readFileSync(resolved, 'utf-8'));
}

module.exports = { cmdReadFile };
