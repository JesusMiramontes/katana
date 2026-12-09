/**
 * Paths — the single module every other katana-tools module calls to learn
 * where the private data repo (and the public repo's own catalog) lives.
 *
 * D-10: the private repo's path is never hardcoded, never derived from cwd.
 * It comes from a gitignored local config, KATANA_DATA_REPO env var, or an
 * explicit error telling the user how to fix it.
 */

const fs = require('fs');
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

function readLocalConfig() {
  const configPath = path.join(repoRoot(), '.katana.local.json');
  if (!fs.existsSync(configPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch (err) {
    error('Failed to parse .katana.local.json: ' + err.message);
  }
}

// ─── Data repo resolution + validation (T-01-01) ──────────────────────────────

let _cachedDataRepo = null;

function dataRepo() {
  if (_cachedDataRepo) return _cachedDataRepo;

  let value = process.env.KATANA_DATA_REPO;
  if (!value) {
    const config = readLocalConfig();
    value = config.data_repo;
  }

  if (!value) {
    error(
      'No data repo configured. Copy .katana.local.json.example to .katana.local.json and ' +
      'set "data_repo" to the absolute path of your private katana-practice repo, or run the ' +
      'katana-setup skill.'
    );
  }

  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    error('data_repo must be an absolute path (got: ' + JSON.stringify(value) + ')');
  }

  if (!fs.existsSync(value) || !fs.statSync(value).isDirectory()) {
    error('data_repo does not exist or is not a directory: ' + value);
  }

  if (!fs.existsSync(path.join(value, '.git'))) {
    error('data_repo is not a git repository: ' + value + ' — run `git init` there first (D-10)');
  }

  // realpathSync is used only for the containment check, so a symlink cannot
  // smuggle the data repo back inside the public repo — the cached/returned
  // value stays the user-supplied absolute path, not its canonicalized form.
  const root = repoRoot();
  const realValue = fs.realpathSync(value);
  const realRoot = fs.realpathSync(root);
  if (realValue === realRoot || realValue.startsWith(realRoot + path.sep)) {
    error('data_repo must live outside the public katana repo (D-08/D-10)');
  }

  const homedir = require('os').homedir();
  let realHome = null;
  try { realHome = fs.realpathSync(homedir); } catch { /* homedir may not exist in sandboxes */ }
  if (realValue === path.parse(realValue).root || (realHome && realValue === realHome)) {
    error('data_repo must not be / or your home directory: ' + value);
  }

  _cachedDataRepo = value;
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
  dataRepo,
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
  ensureStateTree,
  resolveUnder,
  cmdPathsShow,
};
