const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { readJson, ROOT } = require('./helpers.cjs');

// Normalises the ":*" suffix used in the committed settings file to the
// " *" form the permission dialog writes — the two are equivalent.
const norm = (r) => r.replace(/:\*\)$/, ' *)');

test('allow list contains no forbidden git -C, cat, curl, wget or java_home rule', () => {
  const settings = readJson('.claude/settings.json');
  const allow = settings.permissions.allow;
  const patterns = [
    /^Bash\(git -C/,
    /^Bash\(cat[:\s]/,
    /curl/i,
    /wget/i,
    /java_home/,
  ];
  for (const rule of allow) {
    for (const pattern of patterns) {
      assert.ok(
        !pattern.test(rule),
        `settings.json allow contains a forbidden rule: ${rule}`
      );
    }
  }
});

test('allow list contains no bare tool name', () => {
  const settings = readJson('.claude/settings.json');
  const allow = settings.permissions.allow;
  const bareTools = [
    'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Task', 'Agent', 'TodoWrite', 'AskUserQuestion',
  ];
  for (const bare of bareTools) {
    const bad = allow.find((rule) => rule === bare);
    assert.ok(!bad, `settings.json allow contains a forbidden bare tool rule: ${bad}`);
  }
});

test('allow list contains all three katana-CLI prefixes and the date rule', () => {
  const settings = readJson('.claude/settings.json');
  const allow = settings.permissions.allow.map(norm);
  const required = [
    'Bash(node bin/katana-tools.cjs *)',
    'Bash(node ./bin/katana-tools.cjs *)',
    'Bash(node $CLAUDE_PROJECT_DIR/bin/katana-tools.cjs *)',
    'Bash(date -u +%s)',
  ];
  for (const rule of required) {
    assert.ok(
      allow.includes(rule),
      `settings.json allow is missing required rule: ${rule}`
    );
  }
});

test('allow list contains the two committed in-repo data-dir Edit rules, single-slash anchored', () => {
  const settings = readJson('.claude/settings.json');
  const allow = settings.permissions.allow;
  const required = [
    'Edit(/.katana-data/state/scratch/**)',
    'Edit(/.katana-data/practice/src/test/**)',
  ];
  for (const rule of required) {
    assert.ok(
      allow.includes(rule),
      `settings.json allow is missing required rule: ${rule}`
    );
  }
  for (const rule of allow) {
    assert.ok(
      !/^Edit\(\/\//.test(rule),
      `an in-repo data-dir Edit rule is double-slash anchored (resolves from filesystem root, not the working directory): ${rule}`
    );
    assert.ok(
      !/^Edit\(~/.test(rule),
      `an in-repo data-dir Edit rule is ~-anchored, not /-anchored: ${rule}`
    );
    if (rule.startsWith('Edit(')) {
      assert.ok(
        /^Edit\(\//.test(rule),
        `an Edit rule is bare/relative instead of /-anchored: ${rule}`
      );
    }
  }
  assert.equal(
    settings.permissions.additionalDirectories,
    undefined,
    'The external repo\'s absolute-path additionalDirectories entry must not be copied across for the in-repo default'
  );
  assert.ok(
    !allow.some((rule) => rule.startsWith('Read(')),
    'no Read(...) rule is needed for the in-repo default — read-only tools need no approval inside the working directory'
  );
});

test('deny list blocks credential paths and env files, but not WebFetch, git or cat', () => {
  const settings = readJson('.claude/settings.json');
  const deny = settings.permissions.deny;
  const required = [
    'Read(~/.ssh/**)',
    'Read(~/.aws/**)',
    'Read(~/.gnupg/**)',
    'Read(**/.env)',
    'Read(**/.env.*)',
  ];
  for (const rule of required) {
    assert.ok(deny.includes(rule), `settings.json deny is missing required rule: ${rule}`);
  }
  const webFetchDenied = deny.find((rule) => /WebFetch/.test(rule));
  assert.ok(!webFetchDenied, `settings.json deny must not block WebFetch: ${webFetchDenied}`);
  const gitDenied = deny.find((rule) => /git/i.test(rule));
  assert.ok(!gitDenied, `settings.json deny must not block git: ${gitDenied}`);
  const catDenied = deny.find((rule) => /\bcat\b/i.test(rule));
  assert.ok(!catDenied, `settings.json deny must not block cat: ${catDenied}`);
});

test('blockReadsOutsideWorkingDirectories is not committed', () => {
  // With the read block on, Claude Code asks for every shell command its parser cannot
  // statically analyze ($( ), [[ ]]), even inside allowed directories, and a per-user
  // `false` in settings.local.json cannot override a committed `true`. The deny list is
  // the security boundary; keep this key out of the committed file.
  const settings = readJson('.claude/settings.json');
  assert.equal(
    settings.permissions.blockReadsOutsideWorkingDirectories,
    undefined,
    'settings.json must not set permissions.blockReadsOutsideWorkingDirectories'
  );
});

test('settings.local.json.example is valid JSON, uses Edit(// and never Write(', () => {
  const example = readJson('.claude/settings.local.json.example');
  assert.ok(example.permissions, 'settings.local.json.example must have a permissions key');
  const allow = example.permissions.allow || [];
  const hasEditSlashSlash = allow.some((rule) => rule.startsWith('Edit(//'));
  assert.ok(hasEditSlashSlash, 'settings.local.json.example must use at least one Edit(// rule');
  const hasWrite = allow.some((rule) => rule.startsWith('Write('));
  assert.ok(!hasWrite, 'settings.local.json.example must never use Write( rules');
});

test('committed CLAUDE.md contains no GSD: marker', () => {
  const claudeMd = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8');
  assert.ok(
    !claudeMd.includes('GSD:'),
    'CLAUDE.md contains a GSD: marker — claude_md_path has been reverted to ./CLAUDE.md, or the dump was re-injected.'
  );
});

test('committed CLAUDE.md still carries the Katana House Rules', () => {
  const claudeMd = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8');
  assert.ok(
    claudeMd.includes('Katana House Rules'),
    'CLAUDE.md is missing "Katana House Rules" — the file may have been emptied or deleted rather than rewritten.'
  );
});

test('claude_md_path redirect to CLAUDE.local.md has not been reverted', () => {
  const configPath = path.join(ROOT, '.planning', 'config.json');
  if (!fs.existsSync(configPath)) {
    // .planning/ is gitignored; a fresh clone has no config.json. Nothing to assert.
    assert.ok(true, '.planning/config.json absent — redirect check not applicable on a fresh clone');
    return;
  }
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.notEqual(
    config.claude_md_path,
    './CLAUDE.md',
    '.planning/config.json claude_md_path has been reverted to ./CLAUDE.md — this re-enables GSD writing the dump back into the committed file. See D-24.'
  );
  assert.notEqual(
    config.claude_md_path,
    'CLAUDE.md',
    '.planning/config.json claude_md_path has been reverted to CLAUDE.md — this re-enables GSD writing the dump back into the committed file. See D-24.'
  );
});

// Catalog constraint strings must never carry LeetCode's verbatim
// inequality notation. The regex covers a bare "<" as well as
// "<="/">="/">" — the strict `start < end` forms used by the three
// interval records would slip past a "<=|>="-only check.
const INEQUALITY_RE = /<=|>=|\s<\s|\s>\s/;

test('no catalog constraint string carries LeetCode inequality notation', () => {
  const dir = path.join(ROOT, 'catalog', 'problems');
  let examined = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const shard = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const [slug, rec] of Object.entries(shard.problems)) {
      for (const c of rec.constraints || []) {
        examined++;
        assert.ok(
          !INEQUALITY_RE.test(c),
          `${f} / ${slug}: constraint still uses LeetCode inequality notation: ${c}`
        );
      }
    }
  }
  // Recorded for the second test below; re-derived there independently so
  // this test's pass doesn't hide a shrinking walk.
  assert.ok(examined > 0, 'no constraint strings were examined at all');
});

test('the catalog constraint walk examines at least 150 strings', () => {
  const dir = path.join(ROOT, 'catalog', 'problems');
  let examined = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const shard = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const rec of Object.values(shard.problems)) {
      examined += (rec.constraints || []).length;
    }
  }
  assert.ok(
    examined >= 150,
    `expected at least 150 constraint strings across all catalog shards, found ${examined} — an absence-only walk would pass vacuously on an empty or shrunk catalog`
  );
});

test('intervals.json pins the three strict start < end records as explicit prose', () => {
  const shard = readJson('catalog/problems/intervals.json');
  let strictCount = 0;
  for (const rec of Object.values(shard.problems)) {
    for (const c of rec.constraints || []) {
      if (/strictly less than/.test(c)) strictCount++;
    }
  }
  assert.equal(
    strictCount,
    3,
    `expected exactly 3 constraint strings in intervals.json containing "strictly less than" (non-overlapping-intervals, meeting-rooms, meeting-rooms-ii), found ${strictCount} — the strict start < end ordering may have been paraphrased away, which would let the differential-test generator emit invalid intervals`
  );
});

// Public-facing prose must not carry an internal requirement or
// decision ID, and must not reference a file that lives only in the gitignored
// planning tree. The scan is a function over a list of absolute paths — not three
// inlined readFileSync calls — specifically so the self-test below can run it over a
// throwaway fixture instead of a tracked file. See CONTRIBUTING.md's commit
// conventions section for the one place short planning IDs are deliberately kept and
// explained.
const PUBLIC_PROSE = ['README.md', 'CONTRIBUTING.md', 'docs/DESIGN.md', 'docs/EVALS.md'];
const INTERNAL_ID = /\b(SESS|CAT|PRES|MODE|HINT|CODE|GRADE|LECT|QUIZ|MAST|DUR|INT|SET|BACK|ANKI|REL|SHOW|ONB|EVAL|DOG|WR)-[0-9]{2}\b|\bD-[0-9]{1,2}\b|\bT-[0-9]{2}(-[0-9]{2})?\b/;
const DANGLING_REF = /PITFALLS\.md|RESEARCH\.md|\b[0-9]{2}-[0-9]{2}-PLAN\.md\b/;

function scanProse(absPaths, pattern) {
  const findings = [];
  for (const abs of absPaths) {
    const hit = fs.readFileSync(abs, 'utf8').match(pattern);
    if (hit) findings.push({ file: abs, token: hit[0] });
  }
  return findings;
}

test('public-facing prose carries no internal requirement or decision ID', () => {
  const findings = scanProse(PUBLIC_PROSE.map((rel) => path.join(ROOT, rel)), INTERNAL_ID);
  assert.deepEqual(
    findings,
    [],
    `Public-facing prose contains an internal ID: ${JSON.stringify(findings)}. Describe ` +
    `behaviour in plain words — these codes resolve only to planning artifacts that are not ` +
    `in this repository. See CONTRIBUTING.md's commit conventions section for the one place ` +
    `short planning IDs are deliberately kept and explained.`
  );
});

test(`the prose-ID scan covered ${PUBLIC_PROSE.join(', ')}, each non-trivial`, () => {
  for (const rel of PUBLIC_PROSE) {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `${rel} is missing — the internal-ID scan would pass vacuously`);
    const size = fs.readFileSync(abs, 'utf8').length;
    assert.ok(
      size > 2000,
      `${rel} is only ${size} chars — a shrinking or emptied file would make the internal-ID ` +
      `scan pass vacuously without actually having scanned real prose`
    );
  }
});

test('public-facing prose references no file that lives only in the gitignored planning tree', () => {
  const findings = scanProse(PUBLIC_PROSE.map((rel) => path.join(ROOT, rel)), DANGLING_REF);
  assert.deepEqual(
    findings,
    [],
    `Public-facing prose cites a planning-tree-only file a reader cannot open: ` +
    `${JSON.stringify(findings)}. CONTRIBUTING.md's deliberate ".planning/ is gitignored" ` +
    `mentions are allowed — this scan looks only for the specific dangling filenames ` +
    `(PITFALLS.md, RESEARCH.md, NN-NN-PLAN.md), not for the string ".planning/" itself.`
  );
});

test('the prose guard actually fires on a planted ID, over a temp fixture only', () => {
  // This self-test must never write to, append to, or restore a git-tracked
  // file. README.md is owned by other plans in adjacent waves with no branch
  // isolation; a restore-from-copy here would silently clobber concurrent work. A
  // mkdtempSync fixture proves the guard can fail with zero blast radius.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-hygiene-'));
  try {
    const dirty = path.join(dir, 'dirty.md');
    const clean = path.join(dir, 'clean.md');
    fs.writeFileSync(dirty, 'A line mentioning D-99 and PITFALLS.md.\n');
    fs.writeFileSync(clean, 'A line mentioning neither.\n');
    assert.equal(scanProse([dirty], INTERNAL_ID).length, 1, 'guard missed a planted internal ID');
    assert.equal(scanProse([dirty], DANGLING_REF).length, 1, 'guard missed a planted dangling reference');
    assert.deepEqual(scanProse([clean], INTERNAL_ID), [], 'guard false-positived on clean prose');
    assert.deepEqual(scanProse([clean], DANGLING_REF), [], 'guard false-positived on clean prose');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Follow-up: .gitignore is committed to the same public repo
// but was outside the PUBLIC_PROSE scan's reach — its own comments had carried internal
// decision IDs the guard exists to catch elsewhere. Scanned separately rather than
// folded into PUBLIC_PROSE because its total size is far below that list's 2000-char
// non-vacuous-pass floor, which exists for prose documents, not a short rules file.
test('.gitignore comments carry no internal decision ID', () => {
  const findings = scanProse([path.join(ROOT, '.gitignore')], INTERNAL_ID);
  assert.deepEqual(
    findings,
    [],
    `.gitignore contains an internal ID: ${JSON.stringify(findings)}. It is committed to the ` +
    `public repo like any other file — describe the reason for a rule in plain words.`
  );
});

// .planning/ is gitignored (see the rule above) but a force-add (`git add -f`) can
// re-track files under it anyway, as happened with five 07-*-SUMMARY.md files. A
// gitignore rule alone doesn't stop that, so check the index directly.
test('git tracks no file under .planning/', () => {
  const tracked = execFileSync('git', ['ls-files', '.planning'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
  assert.deepEqual(
    tracked,
    [],
    `git is tracking file(s) under .planning/, which must stay gitignored-only: ` +
    `${JSON.stringify(tracked)}. Likely cause: a force-add (git add -f) slipped a planning ` +
    `artifact into the index. Run \`git rm -r --cached .planning\` and commit.`
  );
});

// The forty committed rubric-calibration run files are model-generated
// prose about a path that was handed to the model (a temp directory under the author's own
// machine), committed to a repository intended to go public. Nothing scanned this directory
// before plan 09 of phase 08. The scan reuses the exact INTERNAL_ID regex that already governs
// PUBLIC_PROSE above — never a second copy — so the two definitions can never drift apart, per
// plan 08's own pre-staging audit (recorded in its summary): both the path/hostname/pid grep and
// the internal-identifier grep returned clean over these forty files on that round, so no
// disclosure or narrowing of this scan was required.
const RUN_FILES_DIR = path.join(ROOT, 'katana/fixtures/rubric-calibration/runs');
const LEAKED_PATH = /\/Users\/|\/home\/|\/private\/var\/folders\/|\/tmp\/|[A-Za-z0-9-]+\.local\b|\b[0-9]{3,7}@[A-Za-z0-9.-]+/;

function listJsonFilesRecursive(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listJsonFilesRecursive(abs));
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      out.push(abs);
    }
  }
  return out;
}

test('the rubric-calibration run-file scan actually found files — not vacuous', () => {
  const files = listJsonFilesRecursive(RUN_FILES_DIR);
  assert.ok(
    files.length >= 40,
    `found only ${files.length} run files under katana/fixtures/rubric-calibration/runs/ — ` +
    `expected at least 40. An emptied or renamed directory would otherwise make the leak scan ` +
    `below pass without having scanned anything.`
  );
});

test('rubric-calibration run files carry no absolute path, hostname or process-id-at-hostname', () => {
  const files = listJsonFilesRecursive(RUN_FILES_DIR);
  const findings = scanProse(files, LEAKED_PATH);
  assert.deepEqual(
    findings,
    [],
    `A committed rubric-calibration run file leaks a path/hostname/pid shape: ` +
    `${JSON.stringify(findings)}. These forty files are model-generated prose about a path on ` +
    `the author's own machine, committed to a repository intended to go public — do not drop, ` +
    `re-run or hand-edit a run file to fix a hit; that would bias the denominator the published ` +
    `agreement/accuracy rates rest on. Re-derive a clean replacement run instead.`
  );
});

test('rubric-calibration run files carry no internal requirement or decision ID', () => {
  const files = listJsonFilesRecursive(RUN_FILES_DIR);
  const findings = scanProse(files, INTERNAL_ID);
  assert.deepEqual(
    findings,
    [],
    `A committed rubric-calibration run file leaks an internal ID: ${JSON.stringify(findings)}. ` +
    `These codes resolve only to planning artifacts outside this repository. Do not drop, ` +
    `re-run or hand-edit a run file to fix a hit — that would bias the published rates' ` +
    `denominator; re-derive a clean replacement run instead.`
  );
});

test('the run-file leak scan actually fires on an injected leak, over a temp fixture only', () => {
  // Mirrors the prose guard's own self-test above: proves the scan can fail with zero blast
  // radius on the real committed run files, using a throwaway fixture instead.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katana-hygiene-runs-'));
  try {
    const dirty = path.join(dir, 'dirty.json');
    const clean = path.join(dir, 'clean.json');
    fs.writeFileSync(dirty, '{"note": "ran from /Users/someone/x and mentioned D-99"}\n');
    fs.writeFileSync(clean, '{"note": "a clean committed run file"}\n');
    assert.equal(scanProse([dirty], LEAKED_PATH).length, 1, 'leak-path guard missed a planted absolute path');
    assert.equal(scanProse([dirty], INTERNAL_ID).length, 1, 'leak-path guard missed a planted internal ID');
    assert.deepEqual(scanProse([clean], LEAKED_PATH), [], 'leak-path guard false-positived on a clean run file');
    assert.deepEqual(scanProse([clean], INTERNAL_ID), [], 'leak-path guard false-positived on a clean run file');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('committed settings turn prompt suggestions off', () => {
  // Claude Code's grey next-message suggestions can pre-fill the answer to a
  // complexity or recall question mid-session, which defeats the hint gate.
  const settings = readJson('.claude/settings.json');
  assert.equal(settings.promptSuggestionEnabled, false);
});

// The same guard over everything that ships, not just the public prose: code
// comments, workflows, references, templates, agents and skills. Planning IDs
// and planning-only filenames mean nothing to a reader of a public repo.
test('shipped code, workflows and agents carry no internal planning ID or planning-only file', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((rel) => /^(bin|katana|\.claude|hooks|scripts|\.github)\/|^CLAUDE\.md$/.test(rel))
    .filter((rel) => !rel.endsWith('.json'));
  assert.ok(tracked.length > 40, 'shipped-file scan found too few files — it would pass vacuously');
  const planningOnly = /PITFALLS\.md|RESEARCH\.md|ARCHITECTURE\.md|\bPhase [0-9]\b|\bplan [0-9]{2}-[0-9]{2}\b/;
  const findings = [
    ...scanProse(tracked.map((rel) => path.join(ROOT, rel)), INTERNAL_ID),
    ...scanProse(tracked.map((rel) => path.join(ROOT, rel)), planningOnly),
  ];
  assert.deepEqual(findings, [], `shipped files carry planning references: ${JSON.stringify(findings)}`);
});
