/**
 * Paths — the single module every other katana-tools module calls to learn
 * where the private data repo (and the public repo's own catalog) lives.
 *
 * D-10: the private repo's path is never hardcoded, never derived from cwd.
 * It comes from a gitignored local config, KATANA_DATA_REPO env var, or an
 * explicit error telling the user how to fix it.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { error, assertSlug } = require('./core.cjs');

// ─── Repo root resolution ─────────────────────────────────────────────────────

/**
 * Resolve the public repo root from __dirname upward to the directory
 * containing bin/katana-tools.cjs. Never trust process.cwd().
 */
function repoRoot() {
  // __dirname is <repoRoot>/bin/lib
  return path.resolve(__dirname, '..', '..');
}

// ─── Local config ──────────────────────────────────────────────────────────────

/**
 * The path to .katana.local.json. KATANA_LOCAL_CONFIG_PATH is a test-only
 * override, mirroring the existing KATANA_SETTINGS_LOCAL_PATH seam in env.cjs,
 * so the test suite never rewrites the developer's own gitignored config.
 * Without this seam, `record migrate`'s config-rewrite step would corrupt the
 * developer's real .katana.local.json (and, transitively, settings.local.json)
 * every time the migrate test suite runs.
 */
function localConfigPath() {
  return process.env.KATANA_LOCAL_CONFIG_PATH || path.join(repoRoot(), '.katana.local.json');
}

function readLocalConfig() {
  const configPath = localConfigPath();
  if (!fs.existsSync(configPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch (err) {
    error('Failed to parse .katana.local.json: ' + err.message);
  }
}

// ─── Data repo resolution + validation (T-01-01) ──────────────────────────────

let _cachedDataRepo = null;

/**
 * The one data-dir resolver. Precedence is KATANA_DATA_REPO (the production and
 * test seam) -> .katana.local.json "data_repo" -> <repoRoot>/.katana-data. The
 * default is last on purpose: every test drives this through the env var, and a
 * default that won first would silently redirect the whole suite into the repo.
 *
 * Returns { ok, value, detail, unconfigured, isDefault }. `value` is returned
 * even when ok is false, so `record init` can create and git-init a directory
 * that fails only the "is a git repository" assertion. Never calls error() —
 * core.error() exits the process and cannot be caught, which is why this
 * result-object form exists at all.
 *
 * A data dir INSIDE the public repo is allowed: that is the new default, it is
 * gitignored, and it is its own nested git repo. The .git-existence assertion
 * below is what keeps `record commit` from walking up into the public repo and
 * staging the user's practice files there, so it must never be removed.
 */
function resolveDataRepo() {
  let value = process.env.KATANA_DATA_REPO;
  let unconfigured = false;

  if (!value) {
    const config = readLocalConfig();
    value = config.data_repo;
  }

  if (!value) {
    const defaultPath = path.join(repoRoot(), '.katana-data');
    value = defaultPath;
    unconfigured = !fs.existsSync(defaultPath) || !fs.statSync(defaultPath).isDirectory();
  }

  const isDefault = value === path.join(repoRoot(), '.katana-data');

  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    return {
      ok: false,
      value,
      unconfigured,
      isDefault,
      detail: 'data_repo must be an absolute path (got: ' + JSON.stringify(value) + ')',
    };
  }

  if (!fs.existsSync(value) || !fs.statSync(value).isDirectory()) {
    return {
      ok: false,
      value,
      unconfigured,
      isDefault,
      detail: 'data_repo does not exist or is not a directory: ' + value,
    };
  }

  if (!fs.existsSync(path.join(value, '.git'))) {
    return {
      ok: false,
      value,
      unconfigured,
      isDefault,
      detail: 'data_repo is not a git repository: ' + value + ' — run `git init` there first',
    };
  }

  // realpathSync is defensive here, not a containment check — the containment
  // refusal that used to live here is gone (the in-repo default is now the
  // normal, accepted case). Only the /-and-$HOME refusal remains.
  let realValue = value;
  try { realValue = fs.realpathSync(value); } catch { /* fall back to the unresolved path */ }

  const homedir = require('os').homedir();
  let realHome = null;
  try { realHome = fs.realpathSync(homedir); } catch { /* homedir may not exist in sandboxes */ }
  if (realValue === path.parse(realValue).root || (realHome && realValue === realHome)) {
    return {
      ok: false,
      value,
      unconfigured,
      isDefault,
      detail: 'data_repo must not be / or your home directory: ' + value,
    };
  }

  return { ok: true, value, unconfigured, isDefault };
}

// Claude Code's own transcript tree. Read-only for Katana, and injectable so the
// cost join can be tested against fixture transcripts instead of the user's real
// history — same precedent as KATANA_DATA_REPO above.
function claudeProjectsDir() {
  const override = process.env.KATANA_CLAUDE_PROJECTS_DIR;
  if (override) return override;
  return path.join(os.homedir(), '.claude', 'projects');
}

function dataRepo() {
  if (_cachedDataRepo) return _cachedDataRepo;

  const r = resolveDataRepo();
  if (!r.ok) {
    if (r.unconfigured) {
      error(
        'No data repo configured. Run the katana-setup skill to create the in-repo default ' +
        '(' + r.value + '), or copy .katana.local.json.example to .katana.local.json and set ' +
        '"data_repo" to the absolute path of an external katana-practice repo.'
      );
    }
    error(r.detail);
  }

  _cachedDataRepo = r.value;
  return _cachedDataRepo;
}

// ─── Derived accessors ─────────────────────────────────────────────────────────

function stateDir() {
  return path.join(dataRepo(), 'state');
}

function sessionDir() {
  return path.join(stateDir(), 'session');
}

function backupsDir() {
  return path.join(stateDir(), 'backups');
}

function scratchDir() {
  return path.join(stateDir(), 'scratch');
}

function sessionsDir() {
  return path.join(stateDir(), 'sessions');
}

function eventsPath() {
  return path.join(stateDir(), 'events.jsonl');
}

function masteryPath() {
  return path.join(stateDir(), 'mastery.json');
}

function practiceDir() {
  return path.join(dataRepo(), 'practice');
}

function pomPath() {
  return path.join(practiceDir(), 'pom.xml');
}

function knowledgeDir() {
  return path.join(dataRepo(), 'knowledge');
}

function problemNotePath(slug) {
  assertSlug(slug, 'slug');
  return path.join(knowledgeDir(), 'problems', slug + '.md');
}

function patternTextbookPath(pattern) {
  assertSlug(pattern, 'pattern');
  return path.join(knowledgeDir(), 'patterns', pattern + '.md');
}

function knowledgeIndexPath() {
  return path.join(knowledgeDir(), 'INDEX.md');
}

// The catalog stays in the PUBLIC repo — D-25.
function catalogDir() {
  return path.join(repoRoot(), 'catalog');
}

function catalogPatternsPath() {
  return path.join(catalogDir(), 'patterns.json');
}

function catalogProblemsPath(pattern) {
  assertSlug(pattern, 'pattern');
  return path.join(catalogDir(), 'problems', pattern + '.json');
}

function catalogListPath(list) {
  assertSlug(list, 'list');
  return path.join(catalogDir(), 'lists', list + '.json');
}

function javaTarget() {
  const config = readLocalConfig();
  return config.java_target !== undefined ? config.java_target : '25';
}

/**
 * Wall-clock timeout, in seconds, for a `katana-tools test` run. Default 120:
 * long enough that no legitimate Blind-75-scale unit test reaches it, short
 * enough that a hang does not consume a session. A non-numeric or
 * non-positive test_timeout_sec falls back to 120 rather than disabling the
 * limit — -Dsurefire.timeout=0 means "wait forever", so a bad config value
 * must never reach Maven.
 */
function testTimeoutSec() {
  const config = readLocalConfig();
  const raw = config.test_timeout_sec;
  if (raw === undefined) return 120;
  const n = typeof raw === 'number' ? raw : parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return 120;
  return Math.floor(n);
}

function ensureStateTree() {
  const dirs = [
    stateDir(),
    sessionDir(),
    sessionsDir(),
    backupsDir(),
    scratchDir(),
    path.join(knowledgeDir(), 'problems'),
    path.join(knowledgeDir(), 'patterns'),
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * Join baseDir with the given segments, then assert the resolved real path is
 * still contained within baseDir. Every module that builds a path from user
 * input goes through this (T-01-02).
 */
function resolveUnder(baseDir, ...segments) {
  const joined = path.join(baseDir, ...segments);
  const realBase = fs.realpathSync(baseDir);

  // Resolve the existing prefix of `joined` so a not-yet-created leaf file
  // still gets checked against its real (symlink-resolved) parent directory.
  let toCheck = joined;
  while (!fs.existsSync(toCheck)) {
    const parent = path.dirname(toCheck);
    if (parent === toCheck) break;
    toCheck = parent;
  }
  const realToCheck = fs.realpathSync(toCheck);

  if (realToCheck !== realBase && !realToCheck.startsWith(realBase + path.sep)) {
    error('path escapes ' + baseDir);
  }

  return joined;
}

function cmdPathsShow(raw) {
  const { output } = require('./core.cjs');
  const result = {
    repo_root: repoRoot(),
    data_repo: dataRepo(),
    state_dir: stateDir(),
    practice_dir: practiceDir(),
    knowledge_dir: knowledgeDir(),
    catalog_dir: catalogDir(),
    java_target: javaTarget(),
  };
  output(result, raw, JSON.stringify(result));
}

module.exports = {
  repoRoot,
  localConfigPath,
  resolveDataRepo,
  dataRepo,
  claudeProjectsDir,
  stateDir,
  sessionDir,
  backupsDir,
  scratchDir,
  sessionsDir,
  eventsPath,
  masteryPath,
  practiceDir,
  pomPath,
  knowledgeDir,
  problemNotePath,
  patternTextbookPath,
  knowledgeIndexPath,
  catalogDir,
  catalogPatternsPath,
  catalogProblemsPath,
  catalogListPath,
  javaTarget,
  testTimeoutSec,
  ensureStateTree,
  resolveUnder,
  cmdPathsShow,
};
