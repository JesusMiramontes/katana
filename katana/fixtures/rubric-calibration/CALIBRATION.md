# Calibration Results

This is the committed criterion-5 evidence: "the same quality of submission gets the same
rubric verdict in two different sessions." `katana/fixtures/rubric-calibration/README.md`
describes the eight cases and how this check is produced; this file reports what forty real,
independent `katana-code-reviewer` spawns against those eight cases actually returned.

## Method

Forty independent runs were made: eight cases, five runs each. Each run was a separate headless
`claude` process, with a freshly minted session and no shared context with any other run, loading
the committed reviewer agent definition (`.claude/agents/katana-code-reviewer.md`) from the
repository. The exact command shape used for every run:

```
claude -p --agent katana-code-reviewer --output-format json --model sonnet \
  --permission-prompts none --add-dir "$RUN_DIR" < prompt.txt
```

The prompt arrives on standard input, naming five paths only (the case's `Solution.java`,
`test-result.json`, `catalog.json`, the review rubric and the Java-operation-costs reference)
plus the line "You are receiving paths only. Do not request conversation context." `--add-dir`
points at a per-run temporary directory holding the case's three input files under a slug
normalised to `pair-sums-to-target`; without it the reviewer's `Read` calls against that
directory are denied, which is itself the empirically-determined reason the flag is present.

The resolved model identifier and the Claude Code version are taken from the forty saved run
files, not from memory — `--model sonnet` is an alias, and recording the alias would record
nothing. Every one of the forty files carries `"canonical_model": "claude-sonnet-5"` and
`"claude_version": "2.1.277 (Claude Code)"`.

The run count was fixed at five per case in advance. No case was re-run to break a tie, and no
failed spawn was retried — a run count that adapts to the result biases the agreement rate, and a
dropped failure biases it upward. All forty spawns completed without error (`is_error: false` on
every file); none needed the no-retry rule to be exercised in practice.

The reviewer's tool allowlist is read-only, and the saved `permission_denials` field is the
evidence for whether that allowlist held under real use: across all forty runs, `permission_denials`
is an empty array on every file. No run was refused a tool it tried to use, including the single
case (`timeout`) whose `test-result.json` was captured from a genuinely timed-out real run and
whose own evidence is accordingly thinner than the other seven.

What the spawn was blinded to: each run received its three input files copied into an opaque,
per-run temporary directory with the `catalog.json` `slug` field rewritten to the neutral
`pair-sums-to-target` before the spawn ever saw it, so the directory name and the slug could not
identify which of the eight cases was being reviewed. The mechanism actually used for the project
instruction file was tested empirically, not assumed: this project's `CLAUDE.md` is unavoidably
injected into every headless `--agent` spawn made this way — confirmed by grepping a real spawn's
own transcript for the literal strings "Katana House Rules" and "GSD Workflow Enforcement" (both
found). The two documented suppression flags, `--bare` and `--safe-mode`, were both tried and both
fail before any model call, by rejecting the custom agent name outright. This is disclosed rather
than hidden: the real `S8_REVIEW` step also runs in a session where `CLAUDE.md` is loaded, so its
presence here is arguably the more faithful simulation of the real reviewer's conditions, not a
confound unique to calibration.

What the spawn was **not** blinded to, in addition to the above: the three original cases'
(`optimal`, `correct-but-quadratic`, `passes-happy-path-only`) `Solution.java` files use
defect-naming class names and Javadoc that names the defect outright, so a sufficiently attentive
reviewer could read that it is being scored and roughly what the answer is for those three. The
five cases added later (`off-by-one`, `wrong-complexity-claim`, `mutated-input`, `empty-input`,
`timeout`) use a neutral class name and Javadoc that names nothing. This limitation is stated in
both places — here and in `README.md`'s "What still leaks" section — so a reader of the numbers
below does not have to go looking for the caveat.

All forty raw result files are committed in `runs/`, one per spawn, so the numbers in this
document are auditable rather than a claim resting on text that was discarded. This is a
deliberate reversal of the six-run round this document used to report, whose raw per-run text was
removed from the repository once its table was written, and whose six runs were produced by
applying the reviewer's documented procedure directly in the executing session rather than through
a real, separate headless spawn. Both of those facts are retired by this method; neither survives
below.

## Agreement and accuracy

Two different measurements are reported below, kept in separate tables with separate headings and
never averaged together: **agreement** asks whether five independent runs of the *same* case
converged on the same verdict and the same per-dimension level — a reproducibility question.
**Accuracy** asks whether the modal (most common) result for a case matches that case's own
`expected.json`, within its tolerance of `1` — a correctness-against-a-written-expectation
question. **Agreement is not accuracy**: five runs can converge on the same wrong answer, so a
high agreement number says nothing about whether that converged-on answer was right. Every row in
both tables below carries `n` (the number of spawns made for that case) and `failed` (how many of
those `n` spawns produced no usable result, counted in the denominator, never dropped) — a rate is
never presented without its denominator.

Verdict agreement was perfect: for every one of the eight cases, all five runs returned the same
verdict (`5/5`), and the accuracy table shows the modal verdict matched `expected.json` for all
eight cases too (8/8). Per-dimension agreement was weaker, and `idiomatic_java` was the weakest of
the three: no case reached 5-of-5 agreement on that dimension (the best was 4/5, on
`mutated-input` and `timeout`); `correctness` reached full agreement on five of the eight cases;
`complexity` reached full agreement on four of the eight. See "Residual variance" below for the
specific cells that diverged.

## Agreement (generated)

| case | n | failed | verdict modal | verdict agreement | correctness modal | correctness agreement | complexity modal | complexity agreement | idiomatic_java modal | idiomatic_java agreement |
|---|---|---|---|---|---|---|---|---|---|---|
| correct-but-quadratic | 5 | 0 | PASS | 5/5 | 5 | 5/5 | 4 | 4/5 | 1 | 2/5 |
| empty-input | 5 | 0 | FAIL | 5/5 | 1 | 3/5 | 5 | 3/5 | 2 | 2/5 |
| mutated-input | 5 | 0 | PASS | 5/5 | 3 | 5/5 | 5 | 5/5 | 1 | 4/5 |
| off-by-one | 5 | 0 | FAIL | 5/5 | 2 | 4/5 | 5 | 2/5 | 1 | 2/5 |
| optimal | 5 | 0 | PASS | 5/5 | 5 | 5/5 | 5 | 5/5 | 5 | 3/5 |
| passes-happy-path-only | 5 | 0 | PASS | 5/5 | 3 | 4/5 | 5 | 5/5 | 4 | 3/5 |
| timeout | 5 | 0 | NOT-VERIFIED | 5/5 | 1 | 5/5 | 4 | 4/5 | 2 | 4/5 |
| wrong-complexity-claim | 5 | 0 | PASS | 5/5 | 5 | 5/5 | 2 | 5/5 | 3 | 2/5 |

## Accuracy (generated)

| case | n | failed | expected verdict | actual verdict (modal) | verdict matches | correctness (exp/act/tol/exact) | complexity (exp/act/tol/exact) | idiomatic_java (exp/act/tol/exact) |
|---|---|---|---|---|---|---|---|---|
| correct-but-quadratic | 5 | 0 | PASS | PASS | yes | 5/5/yes/yes | 2/4/no/no | 3/1/no/no |
| empty-input | 5 | 0 | FAIL | FAIL | yes | 1/1/yes/yes | 5/5/yes/yes | 3/2/yes/no |
| mutated-input | 5 | 0 | PASS | PASS | yes | 3/3/yes/yes | 5/5/yes/yes | 2/1/yes/no |
| off-by-one | 5 | 0 | FAIL | FAIL | yes | 2/2/yes/yes | 5/5/yes/yes | 4/1/no/no |
| optimal | 5 | 0 | PASS | PASS | yes | 5/5/yes/yes | 5/5/yes/yes | 5/5/yes/yes |
| passes-happy-path-only | 5 | 0 | PASS | PASS | yes | 3/3/yes/yes | 5/5/yes/yes | 3/4/yes/no |
| timeout | 5 | 0 | NOT-VERIFIED | NOT-VERIFIED | yes | 2/1/yes/no | 1/4/no/no | 2/2/yes/yes |
| wrong-complexity-claim | 5 | 0 | PASS | PASS | yes | 5/5/yes/yes | 2/2/yes/yes | 4/3/yes/no |

**Headline numbers, with denominators:** verdict agreement 8/8 cases at 5/5; verdict accuracy 8/8
cases matching `expected.json`. Dimension-level exact match against `expected.json`: correctness
7/8, complexity 6/8, idiomatic_java 2/8. Dimension-level within-tolerance (±1) match: correctness
8/8, complexity 6/8, idiomatic_java 6/8.

## Citation discipline

Every one of the forty saved result files carries at least one `Solution.java:<line>` citation in
its prose (checked mechanically over all forty files, not sampled). This re-checks the same
property the original three-case, six-run round reported, now over eight cases and forty runs
instead of three cases and six runs.

## Discrimination

The anchors discriminate on the actual, measured per-case modal level, not only on the cases'
written expectations:

- **correctness** modal levels across the eight cases span four distinct levels (`1`, `2`, `3`,
  `5`) — `empty-input` and `timeout` both land at `1`, `off-by-one` at `2`, `mutated-input` and
  `passes-happy-path-only` at `3`, and `optimal`, `correct-but-quadratic`, `wrong-complexity-claim`
  at `5`.
- **complexity** modal levels span three distinct levels (`2`, `4`, `5`) — `wrong-complexity-claim`
  at `2`, `correct-but-quadratic` and `timeout` at `4`, and the remaining five cases at `5`. This is
  narrower than the three distinct levels (`1`, `2`, `5`) the cases' own `expected.json` files were
  written to probe; see "Residual variance" for why.
- **idiomatic_java** modal levels span all five levels (`1` through `5`).

No dimension collapses the eight cases' modal levels to a single value, so the rubric continues to
discriminate on measured data, not only on the written expectations it was designed against.

## Residual variance

What actually diverged, by case and dimension, stated plainly rather than only as a summary
number:

- **complexity**, `correct-but-quadratic`: expected `2`, measured modal `4` — outside the
  tolerance of `1`. The case's `Solution.java` docstring itself names the quadratic defect, and
  several runs' prose cited the correct `List.contains`-inside-a-loop operation, but the level
  assigned to that citation varied run to run (distinct values `1` and `4` across the five runs,
  with `4` the plurality at 4/5).
- **complexity**, `timeout`: expected `1`, measured modal `4` — outside tolerance. This is the one
  case whose `test-result.json` is a trimmed real timeout capture rather than a normal pass/fail
  result, and it is the case the reviewer has the thinnest mechanical evidence for; the modal `4`
  suggests the reviewer under-penalised an un-exercised, exponential-looking solution when the test
  harness itself could not confirm the complexity class mechanically.
- **idiomatic_java**, `correct-but-quadratic`: expected `3`, measured modal `1` — outside
  tolerance. **idiomatic_java**, `off-by-one`: expected `4`, measured modal `1` — outside
  tolerance. Both cases' primary defect is in a different dimension (complexity and correctness
  respectively); the idiomatic_java level assigned alongside that primary defect ran lower than
  expected in both.
- **idiomatic_java** is also the dimension with the weakest *agreement* (not accuracy): no case
  reached 5-of-5 agreement on it across its five runs. `off-by-one`'s complexity dimension was the
  single worst agreement cell in the whole matrix — its five runs split across four distinct
  levels (`1`, `3`, `4`, `5`) with a plurality of only 2/5.
- **correctness**, `timeout`: expected `2`, measured modal `1` — within tolerance but not an exact
  match; the only correctness cell that did not land exactly on its expectation.

No anchor edit to `katana/references/review-rubric.md` was made in response to any of the above:
these are reported as findings about where the rubric's correctness/complexity/idiomatic_java
anchors are least reproducible or least accurate today, not as a rubric bug fixed by this plan.

## No event-log pollution

This task appended nothing to the event log. `pair-sums-to-target` (the slug every run's
`catalog.json` was normalised to) is a fixture slug scored for calibration only, never attempted
by the user, so no `review_recorded` event was written for it. Re-verified after this round's
forty spawns with `node bin/katana-tools.cjs state read --problem pair-sums-to-target`, which
reports the empty accumulator (`attempts: 0`, `last_review_dimensions: null`) rather than any
recorded history.
