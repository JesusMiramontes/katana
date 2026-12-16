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
  // Never let a test fall through to the developer's own .katana.local.json: a test that
  // forgets { dataRepo } must not read or move files in a real practice repo. An explicit
  // KATANA_LOCAL_CONFIG_PATH from the caller still wins.
  if (!env.KATANA_LOCAL_CONFIG_PATH) {
    env.KATANA_LOCAL_CONFIG_PATH = path.join(os.tmpdir(), 'katana-test-no-local-config.json');
  }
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

/**
 * Materialize a fixture Claude Code transcript tree under a throwaway directory,
 * for use as KATANA_CLAUDE_PROJECTS_DIR. Never touches ~/.claude/projects.
 *
 * `spec` is a plain object describing the tree:
 * {
 *   "<project-slug>": {
 *     files: { "<session-id>.jsonl": "<raw file content, newline-joined>", ... },
 *     subagents: {
 *       "<session-id>": {
 *         "agent-x.jsonl": "<raw content>",
 *         "agent-x.meta.json": "<raw content>",
 *         ...
 *       }
 *     }
 *   }
 * }
 *
 * Data-driven rather than hardcoded so each test can build its own tree shape
 * without editing this helper.
 */
function tempClaudeProjects(spec) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-claude-projects-'));
  for (const [projectSlug, projectSpec] of Object.entries(spec)) {
    const projectDir = path.join(root, projectSlug);
    fs.mkdirSync(projectDir, { recursive: true });

    for (const [fileName, content] of Object.entries(projectSpec.files || {})) {
      fs.writeFileSync(path.join(projectDir, fileName), content);
    }

    for (const [sessionId, subagentFiles] of Object.entries(projectSpec.subagents || {})) {
      const subagentsDir = path.join(projectDir, sessionId, 'subagents');
      fs.mkdirSync(subagentsDir, { recursive: true });
      for (const [fileName, content] of Object.entries(subagentFiles)) {
        fs.writeFileSync(path.join(subagentsDir, fileName), content);
      }
    }
  }
  return root;
}

module.exports = { ROOT, katana, tempDataRepo, readJson, tempClaudeProjects };
