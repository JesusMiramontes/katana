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
