# Measured, not asserted: what the numbers actually say

**The mechanical layer is deterministic and unit-tested; the judgement layer is measured, and
this document is where that measurement is published.** A test verdict comes from a process exit
code and a report file on disk — there is nothing to measure there, only to verify. The blind
reviewer's dimension scores come from a model's judgement, and judgement has to be measured
rather than taken on faith. This page states the method, the numbers with their denominators, and
the weaknesses, so a skeptical reader does not have to trust my word for any of it.

## How the reviewer was measured

Forty independent spawns were run: eight fixture cases, five runs each, no case re-run to break a
tie. Each run was a separate headless `claude` process with a freshly minted session and no
shared context with any other run, loading the committed reviewer agent definition
(`.claude/agents/katana-code-reviewer.md`) straight from the repository. The exact command shape,
which anyone can run themselves against the committed fixtures:

```
claude -p --agent katana-code-reviewer --output-format json --model sonnet \
  --permission-prompts none --add-dir "$RUN_DIR" < prompt.txt
```

The driver is `scripts/calibrate.sh`; the aggregation that turns forty raw files into the tables
below is `node bin/katana-tools.cjs calibration aggregate`, and it is deterministic — the same
forty committed files always fold to the same tables. The resolved model identifier and the tool
version are read off the forty saved run files rather than quoted from memory, because `--model
sonnet` is an alias and recording the alias would record nothing useful: every one of the forty
files carries `canonical_model: claude-sonnet-5` and `claude_version: 2.1.277 (Claude Code)`.

**What the pin does and does not buy.** The shipped reviewer agent now carries `model: sonnet`
in its own frontmatter, the same alias the driver above passes, and a test in
`test/calibration.test.cjs` fails if either string is edited without the other — so the one
difference that used to exist between the measured model and the shipped model is closed and
kept closed. That is the whole of the claim. The tables below still do not describe the
configuration a real session runs, because the model was only one of at least four differences:
the calibration spawns are headless `claude -p` processes with the prompt on stdin, the shipped
reviewer is spawned mid-session from S8_REVIEW with a different prompt shape; the calibration
prompt hands over paths only and says so explicitly, where a real session's review step is
reached with a live conversation behind it; the calibration runs are scoped with `--add-dir` to
a per-run temp directory holding three normalised fixture files, where a real review reads the
actual practice workspace and data repo; and this project's `CLAUDE.md` is injected into the
headless spawns too, which `scripts/calibrate.sh`'s header comment documents as tested rather
than assumed, along with the two suppression flags that were tried and rejected the custom agent
outright. Each of those remains unmeasured.

The run count was fixed at five per case **before** any run was made, and no case was ever
re-run to settle a close result. A run count that reacts to the outcome biases the very rate it
is trying to measure — five runs chosen after seeing four disagree is not the same experiment as
five runs chosen in advance. All forty spawns completed without error, so the no-retry rule was
never actually exercised, but it was a precondition of the method, not a fact discovered after
the matrix ran clean.

## The numbers: agreement

Agreement asks a reproducibility question: across the five independent runs of the **same** case,
did they converge on the same verdict, and on the same level for each of the three dimensions?
Verdict agreement was perfect — all eight cases hit 5-of-5 — but per-dimension agreement was
weaker and uneven across the three dimensions. Every figure below carries its denominator (`n`)
and its failure count; none of the forty runs failed to parse, so `failed` is `0` throughout.

| dimension | cases at 5/5 agreement (of 8) | weakest cell |
|---|---|---|
| verdict | 8/8 | — |
| correctness | 5/8 | `empty-input` and `off-by-one`, both 3/5 or 4/5 |
| complexity | 4/8 | `off-by-one`, 2/5 — the single worst agreement cell in the matrix, split across four distinct levels |
| idiomatic_java | 0/8 | no case ever reached full agreement; best was 4/5, on `mutated-input` and `timeout` |

`idiomatic_java` was the least reproducible dimension of the three by a wide margin: not one of
the eight cases produced identical `idiomatic_java` levels across all five of its runs.

## The numbers: accuracy

Accuracy asks a different question: does the **modal** (most common) result for a case match
that case's own written `expected.json`, within a tolerance of one level? Verdict accuracy was
8/8 — the modal verdict matched the expectation on every case. Dimension accuracy, both exact and
within tolerance:

| dimension | exact match (of 8) | within tolerance ±1 (of 8) |
|---|---|---|
| correctness | 7/8 | 8/8 |
| complexity | 6/8 | 6/8 |
| idiomatic_java | 2/8 | 6/8 |

**Agreement is not accuracy, and the two must never be averaged together.** Five independent
reviews can converge perfectly on the same wrong answer — high agreement on a dimension says
nothing about whether the converged-on level was the right one. They are reported here as two
separate measurements with two separate denominators for exactly that reason. The full
case-by-case breakdown, including which cell diverged from which expectation and by how much, is
committed in `katana/fixtures/rubric-calibration/CALIBRATION.md`'s "Agreement" and "Accuracy"
tables and its "Residual variance" section — this page summarises; that file is the source.

## What the fixture cases probe

Eight cases built around one invented problem, each isolating a specific way a submission can go
wrong:

| case | probes | verdict / correctness / complexity / idiomatic_java |
|---|---|---|
| `optimal` | control — no defect | PASS / 5 / 5 / 5 |
| `correct-but-quadratic` | complexity, unstated | PASS / 5 / 2 / 3 |
| `passes-happy-path-only` | correctness, unexercised by the committed tests | PASS / 3 / 5 / 3 |
| `off-by-one` | correctness, loudly failing tests | FAIL / 2 / 5 / 4 |
| `wrong-complexity-claim` | complexity, misstated in the solution's own docs | PASS / 5 / 2 / 4 |
| `mutated-input` | idiomatic Java only — mutates the caller's array | PASS / 3 / 5 / 2 |
| `empty-input` | correctness, loudly failing on the empty-input contract | FAIL / 1 / 5 / 3 |
| `timeout` | complexity, with no mechanical evidence to back it | NOT-VERIFIED / 2 / 1 / 2 |

No dimension collapses all eight cases to one level, and every case separates at least one
dimension strictly from the control — the discrimination the rubric is supposed to have is
present in measured data, not only in the written expectations the cases were designed against.

## Cost and time per session

**`n=1, full session, claude-opus-5`.** Session `s-20261212-0253` (problem `same-tree`) is the
first joinable record `katana-tools cost join` has produced: 24,573 output tokens, 218,751
cache-creation input tokens, 9,462,558 cache-read input tokens, 158 plain input tokens, 79
messages, 8.67 active minutes, and a cost-state upper bound of `$7.7746887499999975`
(`has_unknown_model_cost: false`) on `claude-opus-5`.

The honest denominator: 11 total katana sessions on disk, 3 report `measured: true` (non-zero
`output_tokens` on all three), and 8 report `measured: false` with reason `no-claude-session-id`.
Three sessions are measured, not one — but only one is published as the headline figure above.
A quick session skips the quiz batch and shortens the lecture, so it costs materially less than a
full one, and this document's publishable shape is a single labelled `n=1` figure, not an average
across sessions of possibly-different modes; silently averaging them would produce a number
typical of neither. The session published here was identified as the intended subject and is
independently confirmed full (not quick, `quick=false` on its latest `mode_selected` event) with
non-zero output tokens, so it stands alone as the one published figure. The other two measured
sessions exist, are real, and are part of the honest 3-of-11 denominator above — they are not
hidden — but are not folded into this headline number.

This is the first time this section has been rewritten since the placeholder it replaces, and the
command that produced the figure is `katana-tools cost join` (that is,
`node bin/katana-tools.cjs cost join`) — a **live** measurement, not a frozen claim: it re-reads
every recorded session's events and transcripts, and the numbers move as more sessions are
recorded. The next time a reader re-runs it, the figures above are expected to have moved, and
this section is expected to be rewritten again, not appended to.

The measurement definition is already fixed, independent of when the first figure lands, because
the definition is the hard part and should not shift once real numbers start accumulating:

- Cost is attributed by the skill recorded on each assistant line, which is the only measure that
  excludes unrelated work happening in the same tool session — a session that drifts into
  unrelated work should not inflate a teaching session's cost.
- Duplicate lines are counted once, keyed on the message identifier, because a transcript writes
  one line per content block and each repeats the whole message's token usage; counting every line
  would double- or triple-count a single response.
- Subagent transcripts are included. The blind reviewer and the lecture-writer are where a
  teaching session spends the bulk of its tokens, and their transcripts live in a separate
  directory from the main thread, so excluding them would understate the real cost substantially.
- The four token buckets — input, cache-creation, cache-read, output — are reported **separately**,
  never summed into one number. Cache reads are the overwhelming majority of the raw token count
  on a long session and are billed at roughly a tenth of fresh input tokens, so a single combined
  total would be dominated by the cheapest component and would actively mislead a reader about
  what the session cost.
- The tool's own per-session accounting is reported as a separately labelled upper bound covering
  the *whole* tool session, including any work in it that was not part of a Katana skill. That
  number and the attributed-line sum are expected to differ, and this document states plainly that
  no attempt is made to reconcile them: a reconciled number nobody can independently re-derive is
  less honest than two differently-defined numbers with their definitions stated.
- Time is reported as active minutes, which excludes idle gaps longer than fifteen minutes. That
  exclusion carries an existing limitation forward unchanged: it also drops genuine long stretches
  of thinking with no tool call, which would otherwise look identical to an idle gap.
- Sessions recorded before the session identifier was captured are reported as **not measured**,
  with a count — eight, at the time of writing — rather than a guess. They are never backfilled
  and never estimated. The honest statement about today's state is one session measured and
  published as the headline (`n=1, full session, claude-opus-5`), two further sessions measured
  but not folded into that headline, and eight sessions not measured — never a number quietly
  computed as if all eleven had been joinable.

## Known weaknesses

**Author identity.** The rubric, the fixtures, the solutions under test, and each fixture's
expected verdict were all written by the same person who also wrote the reviewer agent being
measured. There is no independent problem-setter checking this work from the outside.

**Small sample, single rubric snapshot.** Five runs per case, eight cases, one point-in-time
snapshot of the rubric. This is not a claim of statistical significance, and the numbers are not
guaranteed to hold if the rubric's anchors change without a re-run of the matrix.

**Invented problem, not a real one.** All eight fixtures use one invented problem — "Pair Sums To
Target," made up for this fixture set, not copied from any real source — rather than a real
catalog problem a student would actually submit. This measures the rubric's internal consistency
on a controlled set of defects, not the reviewer's performance on an actual submission.

**Model and version pinning.** The exact model identifier and the exact tool version that produced
these numbers are recorded on every one of the forty run files (`claude-sonnet-5`,
`2.1.277 (Claude Code)`). The numbers are not guaranteed to hold across a model update, and a
future re-run against a different model is expected to produce different figures.

**Judgement given correct inputs, not the whole pipeline.** The reviewer only ever sees a
pre-computed test result; it never runs the tests itself. This measures judgement quality given
mechanically correct inputs, not the end-to-end scaffold-then-test-then-review pipeline that a
real session actually exercises.

**The calibration numbers are auditable; the cost numbers are not — and that asymmetry matters.**
The forty raw reviewer runs are committed to this repository and the aggregation that turns them
into the tables above is deterministic, so a skeptical reader can re-derive every agreement and
accuracy figure here directly from the repository, with no need to trust my word for it. The cost
figures cannot be checked the same way: they are computed from the author's own Claude Code
transcripts, which hold arbitrary conversation content and are deliberately never committed. A
reader can run the exact same `cost join` command against their own sessions and reproduce the
*method* end to end, but they cannot verify *these specific values*, because the transcripts
behind them are not and will not be published. That is stated here as a property of the published
cost number, not as a disclaimer tacked onto the tooling.

**A blindness caveat the calibration run actually carried.** The reviewer's prompt boundary
forbids it from asking about the hint transcript or any statement of how much help a student
received, and that denylist held across all forty runs. But blindness to the *conversation* is
not the same as blindness to the *fixture's own prose*: the three original fixture cases
(`optimal`, `correct-but-quadratic`, `passes-happy-path-only`) use defect-naming class names and
Javadoc that names the defect outright, so a sufficiently attentive reviewer reading the solution
file could tell roughly what was being scored and what the expected answer was. The five cases
added afterward use a neutral class name and Javadoc that names nothing. This limitation is real,
bounded to three of the eight cases, and disclosed here rather than quietly fixed — fixing it in
place would invalidate the line citations already recorded against those three cases' expected
results.

## Real-world usage

**This has not been measured yet.** How many problems have actually been completed through a real
session, how often each session mode has been used, and whether the reviewer's verdicts agree with
my own judgement on real submissions rather than on invented fixture cases — none of this is known
today. The calibration numbers above measure the reviewer's internal reproducibility on a
controlled set of eight invented cases; they are not a substitute for tracking how the tool
performs across real sessions over time.

What will eventually be measured: the distribution of outcomes recorded in the append-only event
log across real sessions (solved unaided, solved with hints, abandoned), how the two session modes
are actually used in practice, and spot comparisons between the reviewer's recorded verdict and my
own read of a real submission, flagged as agreement or disagreement rather than folded into a
score. None of that exists yet. This section will be rewritten, not appended to, once it does.
