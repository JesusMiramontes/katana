const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { katana, ROOT } = require('./helpers.cjs');

// The reference files under katana/references/ are governed by the five-section
// contract, but nothing ran the validator over them, so committed files drifted
// out of budget unnoticed. This is a ratchet in both directions: a new violation
// fails, and an allowlisted file that starts passing also fails, so the list can
// only shrink.
//
// The contract-spec reference file itself is an allowlist entry rather than a
// permanent exemption: its findings are three real budget overruns (TL;DR 5/4,
// Info 95/80, 7 takeaway bullets), not an artifact of it quoting the section
// headers it defines.
const ALLOWLIST = new Set([
  'hint-ladder.md',          // What is? 4/3; The operating rules 38/36
  'java-scaffold.md',        // What is? 4/3
  'md-section-contract.md',  // TL;DR 5/4; Info 95/80; 7 takeaway bullets
]);

const REFERENCES_DIR = path.join(ROOT, 'katana', 'references');

function referenceFiles() {
  return fs.readdirSync(REFERENCES_DIR).filter((f) => f.endsWith('.md'));
}

test('every non-allowlisted file under katana/references/ satisfies the five-section contract', () => {
  for (const name of referenceFiles()) {
    if (ALLOWLIST.has(name)) continue;
    const r = katana(['validate-md', path.join('katana', 'references', name)]);
    assert.equal(
      r.json.valid,
      true,
      `${name} fails the five-section contract: ${JSON.stringify(r.json.findings)}`
    );
  }
});

test('every allowlisted file still fails, so the allowlist can only shrink', () => {
  for (const name of ALLOWLIST) {
    const abs = path.join(REFERENCES_DIR, name);
    assert.ok(fs.existsSync(abs), `${name} is allowlisted but no longer exists under katana/references/`);
    const r = katana(['validate-md', path.join('katana', 'references', name)]);
    assert.equal(
      r.json.valid,
      false,
      `${name} now passes the contract — remove it from ALLOWLIST in this test`
    );
  }
});

test('the scan covered every markdown file in the directory', () => {
  const files = referenceFiles();
  assert.ok(
    files.length >= 11,
    `katana/references/ has only ${files.length} .md files — expected at least 11; a reorganization may have moved files out of this scan`
  );
  for (const name of ALLOWLIST) {
    assert.ok(files.includes(name), `ALLOWLIST entry ${name} is not among the files actually scanned`);
  }
});
