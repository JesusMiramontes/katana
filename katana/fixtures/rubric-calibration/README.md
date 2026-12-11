# Rubric Calibration Fixtures

These fixtures are the concrete acceptance check for ROADMAP criterion 5 - "the same quality of
submission gets the same rubric verdict in two different sessions" (`D-R05`, `GRADE-02`/`07`).
They retire RESEARCH Assumption A4: that five behaviourally-anchored levels per dimension are
*more* reproducible than three unanchored levels, instead of leaving that as an unverified hope.

## What these are

Eight cases, each describing an **invented** problem ("Pair Sums To Target" - a
two-indices-sum-to-a-target exercise made up for this fixture set, not copied from LeetCode or
any other source). Seven of the eight are hand-written from scratch. The eighth, `timeout/`, has
a hand-written `Solution.java` and `catalog.json`, but its `test-result.json` was **captured from
a real timed-out run of `katana-tools test` and then trimmed to the same eight keys the other
seven cases use** - the host-identifying lines of the surefire thread dump the real run left
behind (a process id and a machine hostname) are deliberately not committed. No file in this
directory contains third-party problem statement text, which is why it is safe to commit to a
repo intended to go public eventually.

- `optimal/` - a correct, O(n) solution with no defects. The control.
- `correct-but-quadratic/` - a solution that passes every committed test but is quadratic,
  because it calls `List.contains`/`indexOf` inside a loop over the same list. Passing tests says
  nothing about complexity; this case exists to prove the rubric catches that.
- `passes-happy-path-only/` - an O(n) solution that is correct on the common case but silently
  mishandles the empty-input contract because the committed tests never exercise it.
- `off-by-one/` - a loop bound of `nums.length - 1` that never examines the final array index, a
  real `FAIL` on loudly failing tests.
- `wrong-complexity-claim/` - a correct O(n log n) sort-and-two-pointers solution whose own
  Javadoc claims O(n) - complexity misstated rather than merely unstated.
- `mutated-input/` - a correct O(n) solution that mutates the caller's array with sentinel
  values; the two-test suite never asserts the input-unchanged contract, so the defect is a pure
  idiomatic-Java flag with no correctness or complexity cost.
- `empty-input/` - the loud counterpart to `passes-happy-path-only/`: the committed suite does
  exercise the empty-input contract, and the solution throws `ArrayIndexOutOfBoundsException`,
  plus returns `null` instead of an empty array and reuses the same index twice when a value
  repeats. The lowest correctness level in the set.
- `timeout/` - a genuinely exponential (`O(2^n)`, no memoisation) full-subset-enumeration
  solution that a real 20-second `test_timeout_sec` run never finished. The only `NOT-VERIFIED`
  expected verdict and the only complexity-level-1 case in the set.

Each case directory holds exactly four files: `Solution.java`, `test-result.json`,
`catalog.json`, `expected.json`. `expected.json`'s `dimensions` object holds the expected
`correctness`/`complexity`/`idiomatic_java` levels and a `tolerance`, plus a `why` object
explaining which anchor in `katana/references/review-rubric.md` dictates each level.

## Discrimination table

Written from the eight `expected.json` files, not from memory:

| case | probes | verdict / correctness / complexity / idiomatic_java |
|---|---|---|
| `optimal` | control | PASS / 5 / 5 / 5 |
| `correct-but-quadratic` | complexity, unstated | PASS / 5 / 2 / 3 |
| `passes-happy-path-only` | correctness, unexercised | PASS / 3 / 5 / 3 |
| `off-by-one` | correctness, failing tests | FAIL / 2 / 5 / 4 |
| `wrong-complexity-claim` | complexity, misstated | PASS / 5 / 2 / 4 |
| `mutated-input` | idiomatic Java | PASS / 3 / 5 / 2 |
| `empty-input` | correctness, loudly failing | FAIL / 1 / 5 / 3 |
| `timeout` | complexity, no mechanical evidence | NOT-VERIFIED / 2 / 1 / 2 |

No dimension collapses the eight cases to a single level (`correctness` spans 1/2/3/5,
`complexity` spans 1/2/5, `idiomatic_java` spans 2/3/4/5), and every case separates at least one
dimension strictly from the control.

## How to run the calibration check

Spawn `katana-code-reviewer` with a `<required_reading>` block of exactly five paths - the
case's `Solution.java`, its `test-result.json`, its `catalog.json`,
`katana/references/review-rubric.md`, and `katana/references/java-operation-costs.md` - and
nothing else. Add the literal line:

> You are receiving paths only. Do not request conversation context.

Do this for all **eight cases, five independent runs each, forty spawns total**. The run count is
fixed in advance: a borderline case is never re-run to break a tie, because adaptive run counts
bias the agreement rate. **Never show the reviewer a previous run's output and never tell it a
calibration is in progress** - arxiv 2608.25869 found that showing a judge a prior score
compromises its evaluation independence, so the comparison across the five runs of each case
happens outside the reviewer, in the orchestrator, the same way the real `S8_REVIEW` step never
shows a reviewer its own prior verdict.

## What counts as a pass

For each case:

- the returned verdict equals `expected.verdict`;
- each of the three returned `dimensions` levels (`correctness`, `complexity`, `idiomatic_java`)
  is within `expected.tolerance` of the expected level.

And across the five independent runs of the *same* case:

- the three returned `dimensions` levels are **identical**, not merely within tolerance, across
  all five runs. This is the actual criterion-5 check - reproducibility, not accuracy against the
  written expectation. Agreement across runs and accuracy against `expected.json` are two
  different measurements and are reported separately.

`tolerance` is fixed at `1` in every `expected.json`. A tolerance above 1 would make this check
nearly vacuous: on a five-level scale, a tolerance of 2 can only ever fail on at least a
three-level error, which is a far weaker bar than "the same quality of submission gets the same
verdict."

The verdict itself stays three-valued (`PASS`/`FAIL`/`NOT-VERIFIED`) and the five `dimensions`
levels are detail attached to it, never averaged into a score - the calibration check does not
change that rule; it only tests whether the levels are stable across five independent runs.

## What still leaks

Stated plainly, as a limitation rather than buried:

- The three original cases' `Solution.java` files (`optimal/`, `correct-but-quadratic/`,
  `passes-happy-path-only/`) use defect-naming class names (e.g. `PairSumsToTargetQuadratic`) and
  Javadoc that names the defect outright ("passes every committed test but is quadratic"). A
  sufficiently attentive reviewer can read that it is being scored, and roughly what the answer
  is. The five cases added later use the neutral class name `PairSumsToTarget` and a Javadoc that
  names nothing, so the leak is bounded to the original three. Fixing it in place would change
  committed fixtures and invalidate the line citations in their `expected.json` files, so it is
  disclosed rather than rewritten.
- Every case's `catalog.json` `slug` still encodes the case (e.g. `pair-sums-to-target-quadratic`,
  `pair-sums-to-target-timeout`). The driver script normalises this in the per-run copy it hands a
  spawn; the committed file keeps the distinguishing slug so the eight records remain distinct on
  disk.
- All eight cases share one invented problem, so the set measures the rubric's internal
  consistency rather than performance on real submissions.

## Recorded results

Recorded results live in `CALIBRATION.md` in this directory, not only in a plan summary, so the
evidence is a committed file rather than a claim.
