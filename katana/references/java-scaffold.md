# Java Scaffold

## What is?

The Java scaffold is the pair of files `scaffold problem` writes into the private
data repo's Maven practice tree for a given catalog record: one solution class
and one adversarial test class, packaged by pattern, proven to compile before
the user ever sees them.

## Info

**Naming contract** (`bin/lib/scaffold.cjs` `derivePaths`):

| Input | Rule | Example |
|---|---|---|
| pattern slug | strip hyphens, lowercase, to package segment | `arrays-hashing` to `arrayshashing` |
| problem slug | split on hyphen, capitalise each part, join, to class | `two-sum` to `TwoSum` |
| package | `katana.<segment>` | `katana.arrayshashing` |
| solution | `<practice>/src/main/java/katana/<segment>/<Class>.java` | |
| test | `<practice>/src/test/java/katana/<segment>/<Class>Test.java` | |
| FQCN | `katana.<segment>.<Class>Test` | `katana.arrayshashing.TwoSumTest` |
| report | `<practice>/target/surefire-reports/<FQCN>.txt` | |

Both the pattern slug and the problem slug pass through `core.assertSlug` before
any concatenation, and both resulting paths pass through
`paths.resolveUnder(paths.practiceDir(), ...)` — the path-traversal mitigation.

**Deliberate divergence from `$GRIND` (the user's prior repo).** The user's
existing pre-Katana Java practice repo (PROJECT.md's "Prior work") puts solution
methods directly on the test class, in the default package — see
`src/test/java/ValidAnagramTest.java`,
where `isAnagram`, `isAnagramV2` and `isAnagramV3` are all methods defined
*inside* `ValidAnagramTest`. Katana deliberately does not follow that habit.
Two mechanical reasons force the split:

1. `-Dtest=<Class>Test` (the only verification path Katana ever invokes, per
   `CODE-05`) needs a distinct test class to select by name.
2. The paths-only reviewer handoff (D-31) needs a distinct solution file to
   hand to `katana-code-reviewer` — the reviewer is never given the test file's
   assertions or the conversation, only the solution path, the parsed test
   result JSON, and the catalog record.

So: one solution class per problem, under its pattern package, with a comment
inviting variants (`solve`, `solveV2`, ...) — and a separate test class, in the
same package, that calls into it. This changes the user's muscle memory from
`$GRIND`, which is why it is called out explicitly here rather than left
implicit.

**The adversarial test shape.** One `@Test` method per entry in the catalog
record's `required_edge_cases`, not one large test method with many assertions.
Each method is named `edge_<1-based index>_<slugified case>`, carries
`@DisplayName("<the case text verbatim>")`, and its body is a single
`fail("TODO: assert - <the case text>")` placeholder that the session workflow
replaces with a real assertion once the user's solution exists.

**Compile-before-handoff.** Every scaffold run is followed by
`mvn -q -o -B -f <pom> test-compile` before the files are reported as ready.
A scaffold whose generated code does not compile is never handed to the user —
their first action must never be debugging Katana's own generated code.

## Key takeaways

- Solution and test are separate classes, packaged by pattern, never a test
  class holding its own solution methods.
- The test is adversarial and per-edge-case, not one monolithic `@Test`.
- `derivePaths` is deterministic and traversal-safe; the same function is
  called by `scaffold.cjs` and `maven.cjs` so both agree on every path.
- An existing solution file is never overwritten — the scaffold reports
  `solution_existed: true` instead and leaves the user's work alone.

## TL;DR

Two files per problem, split by design (not by accident): a `<Class>.java`
solution under its pattern package, and a `<Class>Test.java` adversarial test
in the same package — a deliberate break from the user's old habit of putting
solution methods on the test class, made for mechanical reasons.

## ELI5

Your old repo kept the answer and the quiz in the same notebook page. Katana
keeps them on separate pages — so a different person (or robot) can grade the
answer page without ever peeking at which quiz questions you were asked.
