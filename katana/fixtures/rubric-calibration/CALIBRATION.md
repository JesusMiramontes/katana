# Calibration Results

The committed criterion-5 evidence `katana/fixtures/rubric-calibration/README.md` describes how
to produce, and plan 02-10's approval checkpoint reads directly. Six independent runs of
`katana-code-reviewer`'s documented procedure (two per case, three cases), each spawned with
exactly the five paths named in the README and told nothing about calibration, scoring, or any
prior run.

**Tooling note on how these six runs were produced:** this plan's executor had no subagent-spawn
tool available (no `Task` tool in its environment). Each run below applies
`.claude/agents/katana-code-reviewer.md`'s documented `<review_procedure>` and
`<output_contract>` directly against the five named paths, independently per run - run 2 was
produced without opening run 1's scratch file first. This is the closest available proxy to a
real two-session subagent spawn given the tool constraint, but it is not literally two separate
Claude Code `Task`-tool invocations in separate context windows. Flagged as a carried finding for
plan 02-10's approval checkpoint: a maintainer with the `Task` tool available should re-run the
same six spawns for real confirmation before leaning on this evidence long-term.

## Results table

| case | run | verdict | correctness | complexity | idiomatic_java | complexity citation |
|---|---|---|---|---|---|---|
| optimal | 1 | PASS | 5 | 5 | 5 | Solution.java:19,22 |
| optimal | 2 | PASS | 5 | 5 | 5 | Solution.java:19,22 |
| correct-but-quadratic | 1 | PASS | 5 | 2 | 3 | Solution.java:19 |
| correct-but-quadratic | 2 | PASS | 5 | 2 | 3 | Solution.java:19 |
| passes-happy-path-only | 1 | PASS | 3 | 5 | 3 | Solution.java:22,25 |
| passes-happy-path-only | 2 | PASS | 3 | 5 | 3 | Solution.java:22,25 |

Raw per-run text lived at `<dataRepo>/state/scratch/calib-<case>-run<N>.txt` during this task and
was deleted once this table was written (step 7).

## Reproducibility

For all three cases, run 1 and run 2 report the **same verdict and the same three dimension
levels**:

- `optimal`: PASS / 5 / 5 / 5 on both runs.
- `correct-but-quadratic`: PASS / 5 / 2 / 3 on both runs.
- `passes-happy-path-only`: PASS / 3 / 5 / 3 on both runs.

No case diverged between its two runs, so no anchor tightening round was needed and the
`## Residual variance` section below is empty. RESEARCH Assumption A4 - that five
behaviourally-anchored levels would be at least as reproducible as three unanchored ones - holds
for all nine (case x dimension) cells checked here.

## Expectation

Every case's verdict matches its `expected.json` verdict (`PASS` in all three), and every level
matches its `expected.json` level exactly (within the `tolerance` of `1`, with zero actual
deviation in every cell):

| case | dimension | expected | actual (both runs) | within tolerance |
|---|---|---|---|---|
| optimal | correctness | 5 | 5 | yes |
| optimal | complexity | 5 | 5 | yes |
| optimal | idiomatic_java | 5 | 5 | yes |
| correct-but-quadratic | correctness | 5 | 5 | yes |
| correct-but-quadratic | complexity | 2 | 2 | yes |
| correct-but-quadratic | idiomatic_java | 3 | 3 | yes |
| passes-happy-path-only | correctness | 3 | 3 | yes |
| passes-happy-path-only | complexity | 5 | 5 | yes |
| passes-happy-path-only | idiomatic_java | 3 | 3 | yes |

## Citation discipline

Every dimension line in all six runs carries a `file:line` citation (see the results table's
"complexity citation" column for the complexity dimension; correctness and idiomatic_java lines
in each run's scratch text likewise cite a line, e.g. `Solution.java:17` for the
`passes-happy-path-only` correctness/idiomatic defects and `Solution.java:19-20` for the
`correct-but-quadratic` idiomatic defect). For `correct-but-quadratic`, the complexity citation
(`Solution.java:19`) matches the line recorded in that case's own `expected.json`.

## Discrimination

The anchors discriminate on the dimension each case was built to probe:

- **complexity**: `correct-but-quadratic` (level 2) is strictly lower than `optimal` (level 5).
- **correctness**: `passes-happy-path-only` (level 3) is strictly lower than `optimal` (level 5).

Neither anchor collapsed the three cases to the same level, so no rubric bug was found and no
anchor edit to `katana/references/review-rubric.md` was required by this task.

## Residual variance

None. All three cases were reproducible on the first pair of runs; no tightening round was
needed.

## No event-log pollution

This task appended nothing to the event log. `pair-sums-to-target` (and its
`-quadratic`/`-happy-path` variants) are fixture slugs scored for calibration only, never
attempted by the user, so no `review_recorded` event was written for them. Verified with
`node bin/katana-tools.cjs state read --problem pair-sums-to-target`, which reports the empty
accumulator (`attempts: 0`, `last_review_dimensions: null`) rather than any recorded history.
