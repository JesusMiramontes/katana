const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function tempDataRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-data-'));
  spawnSync('git', ['init', '-q', dir]);
  // Hermetic identity: `record commit` must not depend on the machine's global
  // git config. Without this, the four `record commit` tests pass locally and
  // fail on any runner (or contributor) with no global user.email.
  spawnSync('git', ['-C', dir, 'config', 'user.name', 'Katana Test']);
  spawnSync('git', ['-C', dir, 'config', 'user.email', 'test@example.invalid']);
  return dir;
}

// Runs the CLI exactly as the workflows do. Returns { code, json, stdout, stderr }.
function katana(args, { dataRepo } = {}) {
  const env = { ...process.env };
  if (dataRepo) env.KATANA_DATA_REPO = dataRepo;
  const r = spawnSync('node', [path.join(ROOT, 'bin', 'katana-tools.cjs'), ...args], {
    cwd: ROOT, env, encoding: 'utf8',
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (_) { /* not JSON */ }
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

module.exports = { ROOT, katana, tempDataRepo, readJson };
