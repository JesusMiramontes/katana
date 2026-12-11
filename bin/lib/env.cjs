/**
 * Env — the SET-01 doctor. One command measures the Java/Maven environment
 * and the private data-repo wiring, reports findings with severities, and
 * fixes only what it is explicitly asked to fix (D-15).
 *
 * `cmdEnvDoctor` must never let a bad environment crash the process (T-04-06):
 * `dataRepo()` is wrapped so a missing/invalid config becomes a finding, not
 * an `error()` exit, and every probe is defensive about a missing `mvn`/`git`.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const paths = require('./paths.cjs');
const maven = require('./maven.cjs');
const { error, output, execCmd, assertEnum, atomicWriteFileSync, readJson } = require('./core.cjs');

// ─── Finding ids (twelve, frozen) ──────────────────────────────────────────

const FINDING_IDS = Object.freeze([
  'DATA_REPO_UNCONFIGURED',
  'DATA_REPO_INVALID',
  'DATA_REPO_TREE_MISSING',
  'JDK_TARGET_MISSING',
  'MVN_FORKS_WRONG_JDK',
  'JAVA_ON_PATH_DIFFERS',
  'POM_MISSING',
  'POM_RELEASE_MISMATCH',
  'MAVEN_CACHE_COLD',
  'MVN_MISSING',
  'PRECOMMIT_HOOK_MISSING',
  'CLAUDE_SETTINGS_LOCAL_MISSING',
]);

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * paths.dataRepo() calls core.error(), which writes to stderr and calls
 * process.exit(1) directly — it never throws, so a try/catch around
 * paths.dataRepo() cannot recover from it (T-04-06 would otherwise kill the
 * whole `env doctor` invocation on the single most common finding). This
 * re-implements dataRepo()'s same five assertions, but returns a result
 * object instead of exiting the process.
 */
function tryDataRepo() {
  let value = process.env.KATANA_DATA_REPO;
  if (!value) {
    const configPath = path.join(paths.repoRoot(), '.katana.local.json');
    if (fs.existsSync(configPath)) {
      try {
        const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
        value = config.data_repo;
      } catch (err) {
        return { ok: false, detail: 'Failed to parse .katana.local.json: ' + err.message };
      }
    }
  }

  if (!value) {
    return {
      ok: false,
      unconfigured: true,
      detail: 'No data repo configured. Copy .katana.local.json.example to .katana.local.json and ' +
        'set "data_repo" to the absolute path of your private katana-practice repo, or run the ' +
        'katana-setup skill.',
    };
  }

  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    return { ok: false, detail: 'data_repo must be an absolute path (got: ' + JSON.stringify(value) + ')' };
  }

  if (!fs.existsSync(value) || !fs.statSync(value).isDirectory()) {
    return { ok: false, detail: 'data_repo does not exist or is not a directory: ' + value };
  }

  if (!fs.existsSync(path.join(value, '.git'))) {
    return { ok: false, detail: 'data_repo is not a git repository: ' + value + ' — run `git init` there first (D-10)' };
  }

  const root = paths.repoRoot();
  const realValue = fs.realpathSync(value);
  const realRoot = fs.realpathSync(root);
  if (realValue === realRoot || realValue.startsWith(realRoot + path.sep)) {
    return { ok: false, detail: 'data_repo must live outside the public katana repo (D-08/D-10)' };
  }

  const homedir = require('os').homedir();
  let realHome = null;
  try { realHome = fs.realpathSync(homedir); } catch { /* homedir may not exist in sandboxes */ }
  if (realValue === path.parse(realValue).root || (realHome && realValue === realHome)) {
    return { ok: false, detail: 'data_repo must not be / or your home directory: ' + value };
  }

  return { ok: true, value };
}

/**
 * The target for the four per-user permission rules. KATANA_SETTINGS_LOCAL_PATH
 * is a test-only override (mirrors the existing KATANA_DATA_REPO seam in
 * paths.cjs) so the test suite never reads or writes the real, gitignored
 * .claude/settings.local.json in this repo.
 */
function settingsLocalPath() {
  return process.env.KATANA_SETTINGS_LOCAL_PATH || path.join(paths.repoRoot(), '.claude', 'settings.local.json');
}

/**
 * The four rules this plan installs, given the realpath-resolved data repo.
 * `Edit(...)` (never `Write(...)`) covers Write, Edit and MultiEdit; `//`
 * anchors at the filesystem root; additionalDirectories is required because
 * blockReadsOutsideWorkingDirectories would otherwise hide the data repo
 * regardless of the Read rule.
 */
function expectedSettingsRules(realDataRepo) {
  return {
    allow: [
      'Edit(//' + realDataRepo + '/state/scratch/**)',
      'Edit(//' + realDataRepo + '/practice/src/test/**)',
      'Read(//' + realDataRepo + '/**)',
    ],
    additionalDirectory: '//' + realDataRepo,
  };
}

function sha256OfFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

function finding(id, severity, title, detail, fixable, fixHint, manual) {
  return {
    id,
    severity,
    title,
    detail,
    fixable: !!fixable,
    fix_hint: fixHint || '',
    manual: manual !== undefined ? manual : null,
  };
}

function extractReleaseFromPom(pomContent) {
  const m = pomContent.match(/<maven\.compiler\.release>\s*(\d+)\s*<\/maven\.compiler\.release>/);
  return m ? m[1] : null;
}

// ─── env doctor ─────────────────────────────────────────────────────────────

function cmdEnvDoctor(raw) {
  const findings = [];
  const javaTarget = paths.javaTarget();

  // ── installed JDKs ──
  const javaHomeV = execCmd('/usr/libexec/java_home', ['-V']);
  const javaHomesRaw = (javaHomeV.stdout + '\n' + javaHomeV.stderr).trim();

  // ── target JDK resolution (D-14) ──
  const resolved = maven.resolveJavaHome();
  if (!resolved.resolved) {
    findings.push(finding(
      'JDK_TARGET_MISSING', 'blocker',
      'Target JDK ' + javaTarget + ' is not installed',
      '/usr/libexec/java_home -v ' + javaTarget + ' failed: ' + (resolved.detail || 'not found'),
      true,
      'env fix --id JDK_TARGET_MISSING returns the install command for the user to run (D-15: never installs unprompted)',
      'brew install --cask temurin@' + javaTarget
    ));
  }

  // ── which JDK mvn forks on ──
  const mvnV = execCmd('mvn', ['-v']);
  const mvnMissing = mvnV.exitCode !== 0 && /not found|No such file|ENOENT/i.test(mvnV.stderr + mvnV.stdout);
  let mvnJavaVersion = null;
  if (mvnMissing || (mvnV.stdout + mvnV.stderr).trim() === '') {
    findings.push(finding(
      'MVN_MISSING', 'blocker',
      'mvn is not available',
      'mvn -v did not run: ' + (mvnV.stderr || mvnV.stdout || 'no output'),
      false,
      'not fixable by this tool',
      'brew install maven'
    ));
  } else {
    const javaVersionMatch = mvnV.stdout.match(/Java version:\s*([^\s,]+)/);
    const runtimeMatch = mvnV.stdout.match(/runtime:\s*(.+)/);
    mvnJavaVersion = javaVersionMatch ? javaVersionMatch[1] : null;
    const mvnRuntime = runtimeMatch ? runtimeMatch[1].trim() : null;
    if (mvnJavaVersion && !mvnJavaVersion.startsWith(javaTarget)) {
      findings.push(finding(
        'MVN_FORKS_WRONG_JDK', 'warning',
        'mvn forks on JDK ' + mvnJavaVersion + ', not the target ' + javaTarget,
        'mvn -v reports Java version: ' + mvnJavaVersion + (mvnRuntime ? (', runtime: ' + mvnRuntime) : ''),
        false,
        'informational only: katana-tools sets JAVA_HOME on the mvn child process it spawns (runMaven), so this mismatch does not affect session test runs',
        null
      ));
    }
  }

  // ── java on PATH ──
  const javaV = execCmd('java', ['-version']);
  const javaOnPathRaw = (javaV.stdout + '\n' + javaV.stderr).trim();
  const javaOnPathMatch = javaOnPathRaw.match(/version "([^"]+)"/);
  const javaOnPath = javaOnPathMatch ? javaOnPathMatch[1] : null;
  if (javaOnPath && !javaOnPath.startsWith(javaTarget)) {
    findings.push(finding(
      'JAVA_ON_PATH_DIFFERS', 'info',
      'java on PATH is ' + javaOnPath + ', not the target ' + javaTarget,
      'java -version reports: ' + javaOnPathRaw.split('\n')[0],
      false,
      'informational only',
      null
    ));
  }

  // ── data repo wiring (D-08/D-09/D-10) ──
  const dr = tryDataRepo();
  let dataRepoValue = null;
  if (!dr.ok) {
    const noConfig = /No data repo configured/i.test(dr.detail || '');
    if (noConfig) {
      findings.push(finding(
        'DATA_REPO_UNCONFIGURED', 'blocker',
        'No private data repo is configured',
        dr.detail,
        true,
        'katana-setup bootstraps a new katana-practice repo and writes .katana.local.json',
        null
      ));
    } else {
      findings.push(finding(
        'DATA_REPO_INVALID', 'blocker',
        'The configured data repo path is invalid',
        dr.detail,
        false,
        'fix the underlying condition (path must be absolute, exist, be a directory, be a git repo, and live outside the public repo), then re-run env doctor',
        dr.detail
      ));
    }
  } else {
    dataRepoValue = dr.value;
    const treeDirs = [
      path.join(dataRepoValue, 'practice'),
      path.join(dataRepoValue, 'knowledge', 'problems'),
      path.join(dataRepoValue, 'state'),
    ];
    const missingTree = treeDirs.filter((d) => !fs.existsSync(d) || !fs.statSync(d).isDirectory());
    if (missingTree.length > 0) {
      findings.push(finding(
        'DATA_REPO_TREE_MISSING', 'warning',
        'The data repo is missing part of its expected tree',
        'missing: ' + missingTree.join(', '),
        true,
        'katana-setup creates the missing directories (ensureStateTree plus mkdir)',
        null
      ));
    }
  }

  // ── POM presence / release ──
  let pomMissing = false;
  let pomRelease = null;
  if (dataRepoValue) {
    const pomPath = paths.pomPath();
    if (!fs.existsSync(pomPath)) {
      pomMissing = true;
      findings.push(finding(
        'POM_MISSING', 'warning',
        'practice/pom.xml does not exist yet',
        'expected at ' + pomPath,
        true,
        'materialise practice/pom.xml from katana/templates/pom.xml.tmpl',
        null
      ));
    } else {
      const pomContent = fs.readFileSync(pomPath, 'utf-8');
      pomRelease = extractReleaseFromPom(pomContent);
      if (pomRelease !== null && pomRelease !== String(javaTarget)) {
        findings.push(finding(
          'POM_RELEASE_MISMATCH', 'blocker',
          'practice/pom.xml targets Java ' + pomRelease + ', not ' + javaTarget,
          'maven.compiler.release=' + pomRelease + ' in ' + pomPath,
          true,
          'rewrite maven.compiler.release to ' + javaTarget,
          null
        ));
      }
    }
  }

  // ── Maven cache warmth ──
  // Skip the probe (emit info instead) when POM_MISSING already fired, so the
  // output does not cascade (two findings pointing at the same missing POM).
  let cacheWarm = null;
  if (dataRepoValue && !pomMissing) {
    const probe = maven.runMaven(['-q', '-o', '-B', '-f', paths.pomPath(), 'dependency:resolve']);
    cacheWarm = probe.exitCode === 0;
    if (!cacheWarm) {
      findings.push(finding(
        'MAVEN_CACHE_COLD', 'warning',
        'The Maven offline cache is not warm',
        'dependency:resolve failed offline (exit ' + probe.exitCode + ')',
        true,
        'env fix --id MAVEN_CACHE_COLD runs dependency:go-offline (online, once)',
        null
      ));
    }
  } else if (pomMissing) {
    findings.push(finding(
      'MAVEN_CACHE_COLD', 'info',
      'Cache warmth not probed because the POM is missing',
      'resolve POM_MISSING first',
      false,
      'not applicable until the POM exists',
      null
    ));
  }

  // ── pre-commit hook identity (both repos) ──
  const repoRoot = paths.repoRoot();
  const committedHookPath = path.join(repoRoot, 'hooks', 'pre-commit');
  const committedHookSha = sha256OfFile(committedHookPath);
  const publicHookPath = path.join(repoRoot, '.git', 'hooks', 'pre-commit');
  const publicHookSha = sha256OfFile(publicHookPath);
  let hookIssues = [];
  if (!publicHookSha || publicHookSha !== committedHookSha) {
    hookIssues.push('public repo (' + publicHookPath + ')');
  }
  if (dataRepoValue) {
    const dataHookPath = path.join(dataRepoValue, '.git', 'hooks', 'pre-commit');
    const dataHookSha = sha256OfFile(dataHookPath);
    if (!dataHookSha || dataHookSha !== committedHookSha) {
      hookIssues.push('data repo (' + dataHookPath + ')');
    }
  }
  if (hookIssues.length > 0) {
    findings.push(finding(
      'PRECOMMIT_HOOK_MISSING', 'blocker',
      'The committed pre-commit hook is missing or stale in: ' + hookIssues.join(', '),
      'sha256 of hooks/pre-commit does not match the installed copy',
      true,
      'katana-setup copies hooks/pre-commit into .git/hooks/pre-commit in both repos and chmod +x',
      null
    ));
  }

  // ── per-user permission rules for the data repo (REL-01) ──
  // The committed .claude/settings.json deliberately carries no write or read
  // rule for the private data repo: its path is per-user and must never appear
  // in a committed file (house rule). /katana-setup writes those rules into the
  // gitignored .claude/settings.local.json instead. Without them every scratch
  // spill and every generated differential test prompts, and
  // blockReadsOutsideWorkingDirectories hides the data repo entirely.
  if (dataRepoValue) {
    const real = fs.realpathSync(dataRepoValue);
    const expected = expectedSettingsRules(real);
    const settingsLocal = readJson(settingsLocalPath(), null);
    const allowList = (settingsLocal && settingsLocal.permissions && settingsLocal.permissions.allow) || [];
    const dirsList = (settingsLocal && settingsLocal.permissions && settingsLocal.permissions.additionalDirectories) || [];
    const missingAllow = expected.allow.filter((rule) => !allowList.includes(rule));
    const missingDir = dirsList.includes(expected.additionalDirectory) ? [] : [expected.additionalDirectory];
    const missing = missingAllow.concat(missingDir);
    if (!settingsLocal || missing.length > 0) {
      findings.push(finding(
        'CLAUDE_SETTINGS_LOCAL_MISSING', 'warning',
        'Per-user permission rules for the data repo are missing from .claude/settings.local.json',
        settingsLocal ? ('missing: ' + missing.join(', ')) : 'file does not exist',
        true,
        'env fix --id CLAUDE_SETTINGS_LOCAL_MISSING writes the four rules using the realpath-resolved data repo path',
        null
      ));
    }
  }

  const ok = !findings.some((f) => f.severity === 'blocker');

  const facts = {
    java_target: javaTarget,
    java_home_target: resolved.resolved ? resolved.javaHome : null,
    java_homes: javaHomesRaw,
    mvn_version: mvnV.stdout || null,
    mvn_java: mvnJavaVersion,
    java_on_path: javaOnPath,
    data_repo: dataRepoValue,
    pom_release: pomRelease,
    cache_warm: cacheWarm,
  };

  output({ ok, findings, facts }, raw);
}

// ─── env fix --id <finding-id> ──────────────────────────────────────────────

function cmdEnvFix(args, raw) {
  const idIdx = args.indexOf('--id');
  const id = idIdx !== -1 ? args[idIdx + 1] : null;
  if (!id) error('Usage: env fix --id <finding-id>');
  assertEnum(id, FINDING_IDS, 'finding id');

  // Exactly one fix per invocation — never a loop over FINDING_IDS, never a
  // fix the doctor did not report (T-04-04).
  let result;
  switch (id) {
    case 'JDK_TARGET_MISSING': {
      const javaTarget = paths.javaTarget();
      result = {
        id,
        fixed: false,
        requires_user: true,
        command: 'brew install --cask temurin@' + javaTarget,
        detail: 'Installing a JDK is a multi-hundred-megabyte system change this script has no ' +
          'mandate to make unprompted (D-15). The user may prefer another vendor than Temurin.',
      };
      break;
    }

    case 'MAVEN_CACHE_COLD': {
      // Deliberately no -o — that is the entire point of warming.
      const r = maven.runMaven(['-q', '-B', '-f', paths.pomPath(), 'dependency:go-offline']);
      result = {
        id,
        fixed: r.exitCode === 0,
        requires_user: false,
        command: null,
        detail: r.exitCode === 0 ? 'dependency:go-offline succeeded' : (r.stderr || r.stdout),
      };
      break;
    }

    case 'POM_RELEASE_MISMATCH': {
      const pomPath = paths.pomPath();
      const javaTarget = paths.javaTarget();
      if (!fs.existsSync(pomPath)) {
        result = { id, fixed: false, requires_user: false, command: null, detail: 'pom.xml does not exist' };
        break;
      }
      const content = fs.readFileSync(pomPath, 'utf-8');
      const rewritten = content.replace(
        /<maven\.compiler\.release>\s*\d+\s*<\/maven\.compiler\.release>/,
        '<maven.compiler.release>' + javaTarget + '</maven.compiler.release>'
      );
      atomicWriteFileSync(pomPath, rewritten);
      result = { id, fixed: true, requires_user: false, command: null, detail: 'maven.compiler.release set to ' + javaTarget };
      break;
    }

    case 'POM_MISSING': {
      const repoRoot = paths.repoRoot();
      fs.mkdirSync(paths.practiceDir(), { recursive: true });
      const pomTmpl = fs.readFileSync(path.join(repoRoot, 'katana', 'templates', 'pom.xml.tmpl'), 'utf-8');
      atomicWriteFileSync(paths.pomPath(), pomTmpl);
      fs.mkdirSync(path.join(paths.practiceDir(), 'src', 'main', 'java'), { recursive: true });
      fs.mkdirSync(path.join(paths.practiceDir(), 'src', 'test', 'java'), { recursive: true });
      result = { id, fixed: true, requires_user: false, command: null, detail: 'practice/pom.xml materialised from template' };
      break;
    }

    case 'DATA_REPO_TREE_MISSING': {
      paths.ensureStateTree();
      result = { id, fixed: true, requires_user: false, command: null, detail: 'ensureStateTree() created the missing directories' };
      break;
    }

    case 'PRECOMMIT_HOOK_MISSING': {
      // Installs into the public repo only — installing into the data repo
      // requires its path, which is a setup-workflow concern (both repos),
      // not a single CLI fix. This fix handles the public repo's copy.
      const repoRoot = paths.repoRoot();
      const src = path.join(repoRoot, 'hooks', 'pre-commit');
      const dest = path.join(repoRoot, '.git', 'hooks', 'pre-commit');
      if (!fs.existsSync(src)) {
        result = { id, fixed: false, requires_user: false, command: null, detail: 'hooks/pre-commit not found' };
        break;
      }
      const content = fs.readFileSync(src);
      fs.writeFileSync(dest, content);
      fs.chmodSync(dest, 0o755);
      result = { id, fixed: true, requires_user: false, command: null, detail: 'installed into the public repo; install into the data repo via katana-setup' };
      break;
    }

    case 'CLAUDE_SETTINGS_LOCAL_MISSING': {
      // Set-union read-modify-write. Claude Code also writes this file when the
      // user clicks "Yes, and don't ask again", so a blind overwrite would
      // discard rules the user saved themselves. Permission lists are flat
      // arrays and Claude Code unions them across settings files anyway, so a
      // deep merge would solve a problem that does not exist.
      const probe = tryDataRepo();
      if (!probe.ok) {
        result = { id, fixed: false, requires_user: true, command: null, detail: probe.detail };
        break;
      }
      const real = fs.realpathSync(probe.value);
      const expected = expectedSettingsRules(real);
      const target = settingsLocalPath();
      const settings = readJson(target, {});
      settings.permissions = settings.permissions || {};
      settings.permissions.allow = settings.permissions.allow || [];
      settings.permissions.additionalDirectories = settings.permissions.additionalDirectories || [];
      let added = 0;
      for (const rule of expected.allow) {
        if (!settings.permissions.allow.includes(rule)) {
          settings.permissions.allow.push(rule);
          added++;
        }
      }
      if (!settings.permissions.additionalDirectories.includes(expected.additionalDirectory)) {
        settings.permissions.additionalDirectories.push(expected.additionalDirectory);
        added++;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      atomicWriteFileSync(target, JSON.stringify(settings, null, 2) + '\n');
      result = {
        id,
        fixed: true,
        requires_user: false,
        command: null,
        detail: 'wrote ' + added + ' data-repo rules into .claude/settings.local.json',
      };
      break;
    }

    case 'DATA_REPO_UNCONFIGURED':
    case 'DATA_REPO_INVALID':
    case 'MVN_FORKS_WRONG_JDK':
    case 'JAVA_ON_PATH_DIFFERS':
    case 'MVN_MISSING':
      result = {
        id,
        fixed: false,
        requires_user: true,
        command: null,
        detail: 'not fixable by env fix; this finding requires the katana-setup workflow or a manual step',
      };
      break;

    default:
      error('No fix implemented for ' + id);
  }

  output(result, raw);
}

module.exports = { cmdEnvDoctor, cmdEnvFix, FINDING_IDS, tryDataRepo };
