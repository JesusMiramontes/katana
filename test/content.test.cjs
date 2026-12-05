const test = require('node:test');
const assert = require('node:assert/strict');
const { katana, readJson } = require('./helpers.cjs');

test('backend topics: every topic has a name and at least five facts', () => {
  const { topics } = readJson('catalog/backend/topics.json');
  assert.ok(Object.keys(topics).length >= 8);
  for (const [slug, t] of Object.entries(topics)) {
    assert.match(slug, /^[a-z0-9-]+$/);
    assert.ok(t.name, `${slug} name`);
    assert.ok(t.facts.length >= 5, `${slug} has ${t.facts.length} facts`);
  }
});

for (const file of ['katana/references/interview-rubric.md', 'katana/references/review-rubric.md']) {
  test(`${file} meets the section contract`, () => {
    const r = katana(['validate-md', file]);
    assert.equal(r.json.valid, true, JSON.stringify(r.json.findings));
  });
}
