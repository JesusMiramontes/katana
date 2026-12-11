const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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

test('committed CLAUDE.md contains no GSD: marker (D-24)', () => {
  const claudeMd = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8');
  assert.ok(
    !claudeMd.includes('GSD:'),
    'CLAUDE.md contains a GSD: marker — claude_md_path has been reverted to ./CLAUDE.md, or the dump was re-injected. See D-24.'
  );
});

test('committed CLAUDE.md still carries the Katana House Rules', () => {
  const claudeMd = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8');
  assert.ok(
    claudeMd.includes('Katana House Rules'),
    'CLAUDE.md is missing "Katana House Rules" — the file may have been emptied or deleted rather than rewritten. See D-24.'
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

// D-26: catalog constraint strings must never carry LeetCode's verbatim
// inequality notation (REL-07). The regex covers a bare "<" as well as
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
