const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { katana, tempDataRepo } = require('./helpers.cjs');

// scaffold problem forks mvn to prove the stub compiles; these
// tests are meaningless without it, so skip rather than fail when it's absent.
const HAS_MVN = spawnSync('mvn', ['-v'], { stdio: 'ignore' }).error === undefined;

test('scaffold materializes shared ListNode/ListTestSupport once for linked-list problems', (t) => {
  if (!HAS_MVN) {
    t.skip('mvn not on PATH');
    return;
  }
  const dataRepo = tempDataRepo();
  const r1 = katana(['scaffold', 'problem', '--slug', 'reverse-linked-list'], { dataRepo });
  assert.equal(r1.json.scaffolded, true, JSON.stringify(r1.json));

  const mainDir = path.join(dataRepo, 'practice', 'src', 'main', 'java', 'katana', 'linkedlist');
  const testDir = path.join(dataRepo, 'practice', 'src', 'test', 'java', 'katana', 'linkedlist');
  assert.ok(fs.existsSync(path.join(mainDir, 'ListNode.java')));
  assert.ok(fs.existsSync(path.join(testDir, 'ListTestSupport.java')));

  // Self-healing (same contract as pom.xml): a user's edit to the helper
  // must survive a later scaffold call for a different linked-list problem.
  const helperPath = path.join(mainDir, 'ListNode.java');
  const marked = fs.readFileSync(helperPath, 'utf8') + '\n// user edit marker\n';
  fs.writeFileSync(helperPath, marked);

  const r2 = katana(['scaffold', 'problem', '--slug', 'reverse-linked-list'], { dataRepo });
  assert.equal(r2.json.scaffolded, true, JSON.stringify(r2.json));
  assert.equal(
    fs.readFileSync(helperPath, 'utf8'), marked,
    'ListNode.java must not be regenerated once it already exists',
  );
});

test('scaffold materializes shared TreeNode/TreeTestSupport once for tree problems, with a null-safe level-order builder', (t) => {
  if (!HAS_MVN) {
    t.skip('mvn not on PATH');
    return;
  }
  const dataRepo = tempDataRepo();
  const r = katana(['scaffold', 'problem', '--slug', 'invert-binary-tree'], { dataRepo });
  assert.equal(r.json.scaffolded, true, JSON.stringify(r.json));

  const mainDir = path.join(dataRepo, 'practice', 'src', 'main', 'java', 'katana', 'trees');
  const testDir = path.join(dataRepo, 'practice', 'src', 'test', 'java', 'katana', 'trees');
  assert.ok(fs.existsSync(path.join(mainDir, 'TreeNode.java')));
  assert.ok(fs.existsSync(path.join(testDir, 'TreeTestSupport.java')));

  // Regression: ArrayDeque rejects null elements, which a level-order tree
  // builder/serializer must be able to hold for a node's missing child.
  const support = fs.readFileSync(path.join(testDir, 'TreeTestSupport.java'), 'utf8');
  assert.ok(!support.includes('ArrayDeque'), 'must use a null-permitting Queue, not ArrayDeque');
});

test('scaffold materializes shared Node/GraphTestSupport once for graph problems', (t) => {
  if (!HAS_MVN) {
    t.skip('mvn not on PATH');
    return;
  }
  const dataRepo = tempDataRepo();
  const r = katana(['scaffold', 'problem', '--slug', 'clone-graph'], { dataRepo });
  assert.equal(r.json.scaffolded, true, JSON.stringify(r.json));

  const mainDir = path.join(dataRepo, 'practice', 'src', 'main', 'java', 'katana', 'graphs');
  const testDir = path.join(dataRepo, 'practice', 'src', 'test', 'java', 'katana', 'graphs');
  assert.ok(fs.existsSync(path.join(mainDir, 'Node.java')));
  assert.ok(fs.existsSync(path.join(testDir, 'GraphTestSupport.java')));
});

test('javaUtilImports emits one import per java.util type the signature names', () => {
  const { javaUtilImports } = require('../bin/lib/scaffold.cjs');
  assert.equal(
    javaUtilImports('List<List<String>> groupAnagrams(String[] strs)'),
    'import java.util.List;\n\n',
  );
  assert.equal(
    javaUtilImports('Map<Integer, List<Integer>> build(Set<Integer> seen)'),
    'import java.util.List;\nimport java.util.Map;\nimport java.util.Set;\n\n',
  );
  assert.equal(javaUtilImports('int maxDepth(TreeNode root)'), '');
  assert.equal(javaUtilImports('int count(Listing x)'), '', 'a type name inside a longer identifier is not a match');
});

// ─── Maven fork budget ─────────────────────────────────────────────────────
//
// Every `scaffold problem` call forks `mvn test-compile`, and that compile is
// UNSCOPED — it builds the whole practice workspace, superlinearly. CI runs a
// two-version Node matrix with no dependency cache, so each fork is paid twice
// per pull request. The tests below therefore add exactly FOUR forks in total:
// one per recognised signature shape (three), plus one extra inside the cleanup
// test, which cannot observe a failed scaffold without a real compile failure.
// The cleanup test's second, succeeding call doubles as the single-method
// shape's end-to-end compile proof rather than being a fifth fork.
//
// DO NOT add a test that loops catalog records through Maven. The "does every
// signature scaffold into something classifiable" question is answered by a
// pure-string assertion in test/catalog.test.cjs, in milliseconds, with no fork.

// Seeds a practice workspace that is ready to compile without a scaffold call:
// pom.xml plus the src trees, materialized from the committed template exactly
// as scaffold.cjs self-heals them. No `mvn` fork is involved.
function seedPracticeWorkspace(dataRepo) {
  const practice = path.join(dataRepo, 'practice');
  fs.mkdirSync(path.join(practice, 'src', 'main', 'java'), { recursive: true });
  fs.mkdirSync(path.join(practice, 'src', 'test', 'java'), { recursive: true });
  fs.copyFileSync(
    path.join(__dirname, '..', 'katana', 'templates', 'pom.xml.tmpl'),
    path.join(practice, 'pom.xml')
  );
  return practice;
}

// Every file under practice/, keyed by repo-relative path, value = bytes.
// target/ is excluded: Maven owns it and writes into it on every fork, so it is
// not part of "the workspace the user sees".
function snapshotPractice(practice) {
  const out = {};
  const walk = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (rel === '' && entry.name === 'target') continue;
      const abs = path.join(dir, entry.name);
      const r = rel === '' ? entry.name : rel + '/' + entry.name;
      if (entry.isDirectory()) walk(abs, r);
      else out[r] = fs.readFileSync(abs, 'utf8');
    }
  };
  walk(practice, '');
  return out;
}

test('a failed scaffold cleans up only what it created, and the single-method shape then compiles', (t) => {
  if (!HAS_MVN) {
    t.skip('mvn not on PATH');
    return;
  }
  const dataRepo = tempDataRepo();
  const practice = seedPracticeWorkspace(dataRepo);

  // arrays-hashing has no shared pattern helpers, so nothing else is
  // materialized into the workspace by the call under test.
  const mainDir = path.join(practice, 'src', 'main', 'java', 'katana', 'arrayshashing');
  const testDir = path.join(practice, 'src', 'test', 'java', 'katana', 'arrayshashing');
  fs.mkdirSync(mainDir, { recursive: true });
  fs.mkdirSync(testDir, { recursive: true });

  // Induce the compile failure from a file the scaffold did not write, so the
  // failure is independent of whatever the template currently renders.
  fs.writeFileSync(
    path.join(mainDir, 'Broken.java'),
    'package katana.arrayshashing;\n\nclass Broken { this is deliberately not Java }\n'
  );

  // Pre-seed the TEST file for the slug under scaffold, with bytes the scaffold
  // would never produce, so "did it delete a pre-existing file" is answerable.
  const preSeededTest =
    'package katana.arrayshashing;\n\nclass TwoSumTest {\n    // pre-existing, hand-written\n}\n';
  fs.writeFileSync(path.join(testDir, 'TwoSumTest.java'), preSeededTest);

  const before = snapshotPractice(practice);

  const failed = katana(['scaffold', 'problem', '--slug', 'two-sum'], { dataRepo });
  assert.equal(failed.json.scaffolded, false, JSON.stringify(failed.json));
  assert.equal(failed.json.compile_error, true, JSON.stringify(failed.json));

  assert.deepEqual(
    snapshotPractice(practice), before,
    'a failed scaffold must leave the workspace byte-identical: no new file, no deleted file'
  );
  assert.equal(
    fs.existsSync(path.join(mainDir, 'TwoSum.java')), false,
    'the solution file this invocation created must be gone'
  );
  assert.equal(
    fs.readFileSync(path.join(testDir, 'TwoSumTest.java'), 'utf8'), preSeededTest,
    'a pre-existing test file must survive the failure untouched'
  );
  assert.deepEqual(
    failed.json.cleaned_up, [path.join(mainDir, 'TwoSum.java')],
    'the payload names exactly what was removed'
  );

  // The guarantee that matters downstream: interview.md reads
  // `solution_existed: true` as "already solved, not a fair interview problem".
  // A leftover stub from the failure above would blacklist the problem forever.
  fs.unlinkSync(path.join(mainDir, 'Broken.java'));
  const ok = katana(['scaffold', 'problem', '--slug', 'two-sum'], { dataRepo });
  assert.equal(ok.json.scaffolded, true, JSON.stringify(ok.json));
  assert.equal(
    ok.json.solution_existed, false,
    'the earlier failure must not make the next call believe a solution already existed'
  );
  assert.equal(ok.json.test_existed, true, 'the genuinely pre-existing test file is still reported');
});

test('the class-style signature shape scaffolds into Java that compiles', (t) => {
  if (!HAS_MVN) {
    t.skip('mvn not on PATH');
    return;
  }
  const dataRepo = tempDataRepo();
  const r = katana(['scaffold', 'problem', '--slug', 'implement-trie-prefix-tree'], { dataRepo });
  assert.equal(r.json.scaffolded, true, JSON.stringify(r.json));

  const solution = fs.readFileSync(r.json.solution, 'utf8');
  assert.ok(
    solution.includes('class Trie { void insert(String word);'),
    'the catalog signature is carried verbatim into the stub so the owner can hand-write it'
  );
  assert.equal(
    /public class Trie\b/.test(solution), false,
    'the scaffold must not guess the operations into real method stubs'
  );
  assert.match(
    solution, /Known-approximate complexity grading/,
    'the known-approximate complexity grading is disclosed in the generated stub'
  );
  assert.match(solution, /one complexity per operation/);
});

test('the slash-separated method-pair signature shape scaffolds into Java that compiles', (t) => {
  if (!HAS_MVN) {
    t.skip('mvn not on PATH');
    return;
  }
  const dataRepo = tempDataRepo();
  const r = katana(['scaffold', 'problem', '--slug', 'encode-and-decode-strings'], { dataRepo });
  assert.equal(r.json.scaffolded, true, JSON.stringify(r.json));

  const solution = fs.readFileSync(r.json.solution, 'utf8');
  assert.ok(
    solution.includes('String encode(List<String> strs) / List<String> decode(String s)'),
    'both halves of the pair are carried verbatim into the stub'
  );
  assert.equal(
    /public String encode\(/.test(solution), false,
    'the scaffold must not render one half of the pair as the single method stub'
  );
});

// ─── signatureKind: pure string, no Maven ──────────────────────────────────

test('signatureKind classifies the three recognised shapes and rejects anything else', () => {
  const { signatureKind, SIGNATURE_KINDS } = require('../bin/lib/scaffold.cjs');

  assert.deepEqual(SIGNATURE_KINDS, ['single-method', 'class-style', 'method-pair']);

  assert.equal(signatureKind('int[] twoSum(int[] nums, int target)'), 'single-method');
  assert.equal(signatureKind('List<List<String>> groupAnagrams(String[] strs)'), 'single-method');
  assert.equal(signatureKind('double findMedian()'), 'single-method');

  assert.equal(
    signatureKind('class Trie { void insert(String word); boolean search(String word); }'),
    'class-style'
  );
  assert.equal(signatureKind('class MedianFinder { void addNum(int num); double findMedian(); }'), 'class-style');

  assert.equal(
    signatureKind('String encode(List<String> strs) / List<String> decode(String s)'),
    'method-pair'
  );

  assert.equal(signatureKind(''), null);
  assert.equal(signatureKind(null), null);
  assert.equal(signatureKind(undefined), null);
  assert.equal(signatureKind('int twoSum(int a) { return a; }'), null, 'a body is not a signature');
  assert.equal(signatureKind('not a signature at all'), null);
});

test('javaUtilImports still resolves the two non-single-method shapes', () => {
  const { javaUtilImports } = require('../bin/lib/scaffold.cjs');
  assert.equal(
    javaUtilImports('String encode(List<String> strs) / List<String> decode(String s)'),
    'import java.util.List;\n\n',
    'a type named in either half of the pair is imported',
  );
  assert.equal(
    javaUtilImports('class Trie { void insert(String word); boolean search(String word); }'),
    '',
    'the trie signature names no java.util type',
  );
  assert.equal(
    javaUtilImports('class LruCache { void put(Map<Integer, Integer> m); }'),
    'import java.util.Map;\n\n',
    'a type named inside a class-style signature is imported',
  );
});
