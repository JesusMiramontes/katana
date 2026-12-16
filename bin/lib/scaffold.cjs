/**
 * Scaffold — turns a catalog record into a compiling Maven solution stub and
 * adversarial test class, proven to compile before the
 * user is handed the files.
 *
 * derivePaths() is exported so session.cjs and maven.cjs compute identical
 * paths from the same rule — see katana/references/java-scaffold.md for the
 * naming contract table.
 */

const fs = require('fs');
const path = require('path');
const paths = require('./paths.cjs');
const { error, output, atomicWriteFileSync, assertSlug } = require('./core.cjs');
const catalog = require('./catalog.cjs');

// ─── Path derivation ───────────────────────────────────────────────────────

function toPackageSegment(patternSlug) {
  assertSlug(patternSlug, 'pattern slug');
  return patternSlug.replace(/-/g, '');
}

function toClassName(problemSlug) {
  assertSlug(problemSlug, 'problem slug');
  const pascal = problemSlug
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  // Java identifiers may not start with a digit — real catalog slugs do
  // (3sum, 4sum, 132-pattern), so prefix rather than reject.
  return /^[0-9]/.test(pascal) ? 'P' + pascal : pascal;
}

function derivePaths(record) {
  const pattern = record.patterns[0];
  assertSlug(pattern, 'pattern slug');
  assertSlug(record.slug, 'problem slug');

  const segment = toPackageSegment(pattern);
  const className = toClassName(record.slug);
  const pkg = 'katana.' + segment;
  const fqcn = pkg + '.' + className + 'Test';

  const solution = paths.resolveUnder(
    paths.practiceDir(), 'src', 'main', 'java', 'katana', segment, className + '.java'
  );
  const test = paths.resolveUnder(
    paths.practiceDir(), 'src', 'test', 'java', 'katana', segment, className + 'Test.java'
  );
  const report = paths.resolveUnder(
    paths.practiceDir(), 'target', 'surefire-reports', fqcn + '.txt'
  );

  return { package: pkg, class: className, fqcn, solution, test, report };
}

// ─── Template fill ─────────────────────────────────────────────────────────

function slugifyCase(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function renderEdgeCaseTests(edgeCases) {
  return edgeCases
    .map((text, i) => {
      const idx = i + 1;
      const name = `edge_${idx}_${slugifyCase(text)}`;
      const escaped = text.replace(/"/g, '\\"');
      return (
        `    @Test\n` +
        `    @DisplayName("${escaped}")\n` +
        `    void ${name}() {\n` +
        `        fail("TODO: assert - ${escaped}");\n` +
        `    }\n`
      );
    })
    .join('\n');
}

// java.util types a catalog signature may name. Each one found in the signature
// becomes an explicit import in the generated stub, so a signature such as
// `List<List<String>> groupAnagrams(String[] strs)` compiles as scaffolded.
const JAVA_UTIL_TYPES = [
  'ArrayDeque', 'ArrayList', 'Arrays', 'Collection', 'Collections', 'Deque', 'HashMap',
  'HashSet', 'Iterator', 'LinkedList', 'List', 'Map', 'PriorityQueue', 'Queue', 'Set',
  'Stack', 'TreeMap', 'TreeSet',
];

function javaUtilImports(signature) {
  const used = JAVA_UTIL_TYPES.filter((t) => new RegExp('\\b' + t + '\\b').test(signature || ''));
  if (used.length === 0) return '';
  return used.map((t) => 'import java.util.' + t + ';').join('\n') + '\n\n';
}

// ─── Signature shapes ──────────────────────────────────────────────────────
//
// A catalog `signature` is not always one method. Three shapes occur in real
// records, and only the first can be interpolated straight into
// `public <signature> { ... }`:
//
//   single-method  int[] twoSum(int[] nums, int target)
//   class-style    class Trie { void insert(String word); boolean search(String word); }
//   method-pair    String encode(List<String> strs) / List<String> decode(String s)
//
// Before this classifier existed, the last two were pasted in as if they were
// the first, and the result did not parse — so those five problems could never
// be scaffolded at all.
//
// DISCLOSURE, carried into the generated stub as well so the owner reads it
// where it bites: the review rubric grades complexity against the catalog's
// single `optimal_time` per problem, and a multi-operation type has one
// complexity per operation — a trie's insert, search and startsWith are not
// the same cost. These five now scaffold and compile, and their complexity
// grading is known-approximate until the catalog can express per-operation
// complexity.

const SIGNATURE_KINDS = ['single-method', 'class-style', 'method-pair'];

// `<return type> <name>(<params>)` and nothing else. One unnested parameter
// list, no body, no trailing text.
function isMethodSignature(text) {
  return /^[\w$<>[\],.?\s]+\s[A-Za-z_$][\w$]*\([^()]*\)$/.test(text);
}

function signatureKind(signature) {
  const s = (signature || '').trim();
  if (!s) return null;
  if (/^class\s+[A-Za-z_$][\w$]*\s*\{[\s\S]*\}$/.test(s)) return 'class-style';
  // Braces that are not the class-style shape mean a method body was pasted in,
  // which is not a signature.
  if (/[{}]/.test(s)) return null;
  if (s.includes('/')) {
    const halves = s.split('/').map((h) => h.trim());
    return halves.length === 2 && halves.every(isMethodSignature) ? 'method-pair' : null;
  }
  return isMethodSignature(s) ? 'single-method' : null;
}

// The template stays a dumb interpolation target and gains one `{{BODY}}` slot,
// rather than growing a second template file. One template means the package
// declaration, the problem header Javadoc and the class declaration have
// exactly one definition between all three shapes; a second file would
// duplicate them and let them drift. The slot is filled here because choosing
// between shapes is logic, and the template holds no logic.
function renderSolutionBody(signature) {
  const s = (signature || '').trim();
  if (signatureKind(s) === 'single-method') {
    return (
      '    public ' + s + ' {\n' +
      '        throw new UnsupportedOperationException("not implemented");\n' +
      '    }'
    );
  }
  // class-style, method-pair, and any shape the classifier does not recognise.
  // An unrecognised shape falls through to here on purpose: a body-less stub
  // always compiles, and a scaffold that emits Java which does not parse is
  // the exact failure this whole branch exists to remove.
  const verbatim = s.split('*/').join('* /');
  return [
    '    /**',
    '     * TODO: hand-write the operations this problem needs.',
    '     *',
    '     * Catalog signature, verbatim:',
    '     *',
    '     *   ' + verbatim,
    '     *',
    '     * This signature declares more than one operation, so the scaffold writes no',
    '     * method stub for it: which fields each operation needs is part of the problem,',
    '     * and generating them would hand you the design.',
    '     *',
    '     * Known-approximate complexity grading: the review rubric grades complexity',
    '     * against this problem\'s single catalog optimal_time, and a multi-operation type',
    '     * has one complexity per operation. The complexity dimension of the verdict on',
    '     * this problem is approximate until the catalog can express per-operation',
    '     * complexity. Correctness and idiomatic Java are unaffected.',
    '     */',
  ].join('\n');
}

function fillTemplate(tmplContent, vars) {
  let out = tmplContent;
  for (const [key, value] of Object.entries(vars)) {
    out = out.split('{{' + key + '}}').join(value);
  }
  return out;
}

/** The fresh solution file `scaffold problem` writes; shared with `review prepare`'s stub check. */
function renderSolutionStub(record, derived) {
  const repoRoot = require('./paths.cjs').repoRoot();
  const solutionTmpl = fs.readFileSync(
    path.join(repoRoot, 'katana', 'templates', 'Solution.java.tmpl'), 'utf-8'
  );
  return fillTemplate(solutionTmpl, {
    PACKAGE: derived.package,
    CLASS: derived.class,
    IMPORTS: javaUtilImports(record.signature),
    BODY: renderSolutionBody(record.signature),
    SLUG: record.slug,
    URL: record.url,
    RESTATEMENT: record.restatement,
  });
}

// ─── Shared domain helper classes ─────────────────────────────────────────
// Some patterns (linked-list, trees, ...) need a shared node type plus a
// test-side builder/comparator, rather than per-problem boilerplate. These
// are generated once into the pattern's package and self-heal like pom.xml:
// if the file already exists, it is never touched again, so a user's own
// edits to it survive every later scaffold call.

const PATTERN_HELPERS = {
  'linked-list': {
    main: [{ tmpl: 'ListNode.java.tmpl', file: 'ListNode.java' }],
    test: [{ tmpl: 'ListTestSupport.java.tmpl', file: 'ListTestSupport.java' }],
  },
  trees: {
    main: [{ tmpl: 'TreeNode.java.tmpl', file: 'TreeNode.java' }],
    test: [{ tmpl: 'TreeTestSupport.java.tmpl', file: 'TreeTestSupport.java' }],
  },
  graphs: {
    main: [{ tmpl: 'Node.java.tmpl', file: 'Node.java' }],
    test: [{ tmpl: 'GraphTestSupport.java.tmpl', file: 'GraphTestSupport.java' }],
  },
};

function materializePatternHelpers(pattern, derived, repoRoot) {
  const helpers = PATTERN_HELPERS[pattern];
  if (!helpers) return;

  const mainDir = path.dirname(derived.solution);
  const testDir = path.dirname(derived.test);

  for (const h of helpers.main || []) {
    const dest = path.join(mainDir, h.file);
    if (fs.existsSync(dest)) continue;
    const tmpl = fs.readFileSync(path.join(repoRoot, 'katana', 'templates', h.tmpl), 'utf-8');
    fs.mkdirSync(mainDir, { recursive: true });
    atomicWriteFileSync(dest, fillTemplate(tmpl, { PACKAGE: derived.package }));
  }

  for (const h of helpers.test || []) {
    const dest = path.join(testDir, h.file);
    if (fs.existsSync(dest)) continue;
    const tmpl = fs.readFileSync(path.join(repoRoot, 'katana', 'templates', h.tmpl), 'utf-8');
    fs.mkdirSync(testDir, { recursive: true });
    atomicWriteFileSync(dest, fillTemplate(tmpl, { PACKAGE: derived.package }));
  }
}

// ─── Scaffold command ──────────────────────────────────────────────────────

// Returns true only if the file was there and is now gone. Any failure is
// swallowed rather than thrown: the caller is already on the compile-error
// path, and a cleanup problem must not replace the compile output the user
// needs to read with an unrelated filesystem stack trace.
function unlinkIfPresent(filePath) {
  try {
    fs.unlinkSync(filePath);
    return true;
  } catch (_) {
    return false;
  }
}

function cmdScaffoldProblem(args, raw) {
  const slugIdx = args.indexOf('--slug');
  const slug = slugIdx !== -1 ? args[slugIdx + 1] : null;
  if (!slug) error('Usage: scaffold problem --slug <slug>');

  const result = scaffoldProblem(slug);
  if (result.compile_error) process.exitCode = 1;
  output(result, raw);
}

/**
 * Report how much of an existing test file still needs authoring, so a re-scaffold
 * (resume, re-solve, review) fills only what is missing instead of re-adding a
 * second differential test (a duplicate method that would not compile) or skipping
 * placeholders a crash left behind.
 */
function testAuthoringStatus(testPath) {
  if (!testPath || !fs.existsSync(testPath)) return { placeholders_remaining: 0, has_differential: false };
  const src = fs.readFileSync(testPath, 'utf-8');
  const placeholders = (src.match(/fail\("TODO: assert/g) || []).length;
  return { placeholders_remaining: placeholders, has_differential: /\bdifferential_random_/.test(src) };
}

/**
 * The value-returning core of `scaffold problem`, shared with `review prepare`. Never
 * calls output(); returns either the success shape or { scaffolded:false, compile_error:true, ... }.
 */
function scaffoldProblem(slug) {
  assertSlug(slug, 'problem slug');

  const record = catalog.findRecord(slug);
  if (!record) {
    error('No catalog record for ' + slug + '. Author one first via katana-catalog-builder.');
  }

  // Self-healing: materialise practice/pom.xml and the src trees if absent.
  // This must happen BEFORE derivePaths(), because derivePaths() calls
  // paths.resolveUnder(practiceDir(), ...), which realpathSync()s practiceDir()
  // and therefore requires it to already exist.
  const repoRoot = require('./paths.cjs').repoRoot();
  fs.mkdirSync(paths.practiceDir(), { recursive: true });
  if (!fs.existsSync(paths.pomPath())) {
    const pomTmpl = fs.readFileSync(path.join(repoRoot, 'katana', 'templates', 'pom.xml.tmpl'), 'utf-8');
    atomicWriteFileSync(paths.pomPath(), pomTmpl);
    fs.mkdirSync(path.join(paths.practiceDir(), 'src', 'main', 'java'), { recursive: true });
    fs.mkdirSync(path.join(paths.practiceDir(), 'src', 'test', 'java'), { recursive: true });
  }

  const derived = derivePaths(record);

  materializePatternHelpers(record.patterns[0], derived, repoRoot);

  let solutionExisted = false;
  if (fs.existsSync(derived.solution)) {
    solutionExisted = true;
  } else {
    const filled = renderSolutionStub(record, derived);
    fs.mkdirSync(path.dirname(derived.solution), { recursive: true });
    atomicWriteFileSync(derived.solution, filled);
  }

  let testExisted = false;
  if (fs.existsSync(derived.test)) {
    testExisted = true;
  } else {
    const testTmpl = fs.readFileSync(
      path.join(repoRoot, 'katana', 'templates', 'SolutionTest.java.tmpl'), 'utf-8'
    );
    const filled = fillTemplate(testTmpl, {
      PACKAGE: derived.package,
      CLASS: derived.class,
      IMPORTS: javaUtilImports(record.signature),
      EDGE_CASE_TESTS: renderEdgeCaseTests(record.required_edge_cases || []),
    });
    fs.mkdirSync(path.dirname(derived.test), { recursive: true });
    atomicWriteFileSync(derived.test, filled);
  }

  // Prove it compiles before handing off.
  const maven = require('./maven.cjs');
  let compileResult = maven.runMaven(['-q', '-o', '-B', '-f', paths.pomPath(), 'test-compile']);
  let warmed = false;
  if (compileResult.exitCode !== 0) {
    const offlineFailure = /Cannot access|was cached in the local repository|ResolutionException|offline mode/i.test(
      compileResult.stderr + compileResult.stdout
    );
    if (offlineFailure) {
      compileResult = maven.runMaven(['-q', '-B', '-f', paths.pomPath(), 'test-compile']);
      warmed = true;
    }
  }

  if (compileResult.exitCode !== 0) {
    // Remove exactly the files THIS invocation created, and never one that
    // already existed. `solutionExisted`/`testExisted` were captured above,
    // before anything was written, which is what makes that distinction safe.
    //
    // WHY THIS IS NOT OPTIONAL. The compile above is an UNSCOPED,
    // whole-workspace `test-compile`. A failed scaffold that leaves its
    // uncompilable Java behind makes every subsequent scaffold call fail on
    // that same stale file — for all 75 problems, not just this one — until
    // someone deletes it by hand. One bad template fill bricks the whole tool.
    //
    // It is also the only thing standing between a failure and a FALSE
    // `solution_existed: true` on the next call for this slug.
    // katana/workflows/interview.md reads `solution_existed: true` as "already
    // solved, not a fair interview problem", so a leftover stub would
    // permanently blacklist the problem from mock interviews. Do not remove
    // this branch and do not make it conditional on anything.
    //
    // Deliberately NOT removed: pom.xml and the materialized pattern helpers
    // (ListNode.java, TreeNode.java, Node.java and their test-side support
    // classes). Those are shared, self-healing artifacts with their own
    // survive-a-user-edit contract, already under test; deleting them here
    // would break that contract and is out of scope for a compile failure.
    const cleanedUp = [];
    if (!solutionExisted && unlinkIfPresent(derived.solution)) cleanedUp.push(derived.solution);
    if (!testExisted && unlinkIfPresent(derived.test)) cleanedUp.push(derived.test);

    const combined = (compileResult.stdout + '\n' + compileResult.stderr).trim();
    const lastLines = combined.split('\n').slice(-40).join('\n');
    return {
      scaffolded: false, compile_error: true, detail: lastLines, cleaned_up: cleanedUp,
      offending_files: offendingFiles(combined),
    };
  }

  return {
    scaffolded: true,
    solution: derived.solution,
    test: derived.test,
    fqcn: derived.fqcn,
    class: derived.class,
    package: derived.package,
    report: derived.report,
    solution_existed: solutionExisted,
    test_existed: testExisted,
    edge_cases: record.required_edge_cases,
    warmed,
    ...testAuthoringStatus(derived.test),
  };
}

/** The .java files javac complained about, so a broken file elsewhere in the workspace is named. */
function offendingFiles(compilerOutput) {
  const found = new Set();
  const re = /\[ERROR\]\s+(\/[^\s:]+\.java)/g;
  let m;
  while ((m = re.exec(compilerOutput)) !== null) found.add(m[1]);
  return Array.from(found);
}

module.exports = {
  javaUtilImports, cmdScaffoldProblem, derivePaths, signatureKind, SIGNATURE_KINDS,
  scaffoldProblem, testAuthoringStatus, renderSolutionStub, offendingFiles, fillTemplate, renderSolutionBody,
  isMethodSignature, toClassName, toPackageSegment, renderEdgeCaseTests,
};
