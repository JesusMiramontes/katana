const test = require('node:test');
const assert = require('node:assert/strict');
const { readJson } = require('./helpers.cjs');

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

test('blockReadsOutsideWorkingDirectories is enabled', () => {
  const settings = readJson('.claude/settings.json');
  assert.equal(
    settings.permissions.blockReadsOutsideWorkingDirectories,
    true,
    'settings.json must set permissions.blockReadsOutsideWorkingDirectories to true'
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
