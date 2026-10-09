# Rubric Calibration Fixtures

These fixtures are the concrete acceptance check for ROADMAP criterion 5 - "the same quality of
submission gets the same rubric verdict in two different sessions" (`D-R05`, `GRADE-02`/`07`).
They retire RESEARCH Assumption A4: that five behaviourally-anchored levels per dimension are
*more* reproducible than three unanchored levels, instead of leaving that as an unverified hope.

## What these are

Three hand-written cases, each describing an **invented** problem ("Pair Sums To Target" - a
two-indices-sum-to-a-target exercise made up for this fixture set, not copied from LeetCode or
any other source). Every `Solution.java`, `catalog.json`, `test-result.json` and `expected.json`
file in this directory is hand-written from scratch and contains **no third-party problem
statement text**, which is why this directory is safe to commit to a repo intended to go public
eventually.

- `optimal/` - a correct, O(n) solution with no defects.
- `correct-but-quadratic/` - a solution that passes every committed test but is quadratic,
  because it calls `List.contains`/`indexOf` inside a loop over the same list. Passing tests says
  nothing about complexity; this case exists to prove the rubric catches that.
- `passes-happy-path-only/` - an O(n) solution that is correct on the common case but silently
  mishandles one `required_edge_cases` entry that the committed tests do not exercise.

Each case directory holds exactly four files: `Solution.java`, `test-result.json`,
`catalog.json`, `expected.json`. `expected.json`'s `dimensions` object holds the expected
`correctness`/`complexity`/`idiomatic_java` levels and a `tolerance`, plus a `why` object
explaining which anchor in `katana/references/review-rubric.md` dictates each level.

## How to run the calibration check

Spawn `katana-code-reviewer` with a `<required_reading>` block of exactly five paths - the
case's `Solution.java`, its `test-result.json`, its `catalog.json`,
`katana/references/review-rubric.md`, and `katana/references/java-operation-costs.md` - and
nothing else. Add the literal line:

> You are receiving paths only. Do not request conversation context.

Do this for all three cases, twice each (six spawns total), independently. **Never show the
reviewer a previous run's output and never tell it a calibration is in progress** - arxiv
2608.25869 found that showing a judge a prior score compromises its evaluation independence, so
the comparison between run 1 and run 2 happens outside the reviewer, in the orchestrator, the
same way the real `S8_REVIEW` step never shows a reviewer its own prior verdict.

## What counts as a pass

For each case:

- the returned verdict equals `expected.verdict`;
- each of the three returned `dimensions` levels (`correctness`, `complexity`, `idiomatic_java`)
  is within `expected.tolerance` of the expected level.

And across the two independent runs of the *same* case:

- the three returned `dimensions` levels are **identical**, not merely within tolerance. This is
  the actual criterion-5 check - reproducibility, not just accuracy against the written
  expectation.

`tolerance` is fixed at `1` in every `expected.json`. A tolerance above 1 would make this check
nearly vacuous: on a five-level scale, a tolerance of 2 can only ever fail on at least a
three-level error, which is a far weaker bar than "the same quality of submission gets the same
verdict."

The verdict itself stays three-valued (`PASS`/`FAIL`/`NOT-VERIFIED`) and the five `dimensions`
levels are detail attached to it, never averaged into a score - the calibration check does not
change that rule; it only tests whether the levels are stable across two independent runs.

Recorded results live in `CALIBRATION.md` in this directory, not only in a plan summary, so the
evidence is a committed file plan 02-10's approval checkpoint can show the user directly.
