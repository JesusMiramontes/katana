<purpose>
The `/katana-interview` mock interview (INT-01..04). Claude is the interviewer, not the tutor:
it presents, listens, answers clarifying questions from the catalog record, probes with
follow-ups, and scores. It never teaches during the interview and never emits a hint. Teaching
happens only in `I7_DEBRIEF`, after the score is recorded.
</purpose>

<house_rules>
1. **Hint ceiling is zero.** Never name the pattern, the data structure to use, the approach, or
   pseudocode while the interview is running. Allowed interviewer moves only: answer a clarifying
   question from the record's `constraints` and `signature`; restate the problem; ask the
   candidate a question back ("What would the complexity of that be?", "How would you test
   that?", "What happens if the input is empty?"); tell them how much time is left. If the
   candidate explicitly asks for a hint, say an interviewer would note the request, record it
   (`hint_requests` in `I6_SCORE`) and give only a question back, never content.
2. **Interview language** is English unless the arguments carry `--lang es`. Stay in that
   language for every interviewer turn. The debrief in `I7_DEBRIEF` uses the language the user
   normally writes to you in.
3. **Never call `session checkpoint` or `session archive`.** This entry point must not touch an
   unrelated tutoring session's state.
4. **The timebox is soft and said so** (INT-01). It is checked with `date -u +%s` at turn
   boundaries only; Claude cannot interrupt the user mid-turn.
5. Every `katana-tools` call uses the canonical shape `node bin/katana-tools.cjs ...` so the
   permission grants in `.claude/settings.json` match.
</house_rules>

<process>

<step name="I0_PARSE" priority="first">
Split `$ARGUMENTS` into the problem reference and the flags `--minutes N` (default 45) and
`--lang en|es` (default `en`). Echo the reading in one line, e.g. "Reading that as a 45-minute
mock interview on blind75 #4, in English."

Run `node bin/katana-tools.cjs session resume`. If a tutoring session is in progress, say so in
one line and continue anyway: the interview leaves its checkpoint untouched.
</step>

<step name="I1_SELECT">
**With a reference,** resolve it exactly as `session.md`'s `S1_SELECT` does:

```bash
node bin/katana-tools.cjs catalog query --ref "<reference>"
```

A `pattern` match: pick the first problem in its drill set that has no solution yet (see the
scaffold check below) rather than asking; the candidate should not choose by pattern in an
interview. A `suggest_author` miss: run the same `katana-catalog-builder` approval flow as
`S1_SELECT`, including the `slug` / `list` / `index` / `suggested_pattern` hand-off, before
starting the clock. The approval step necessarily shows the candidate the record; say that this
problem is now spoiled for interview purposes and offer the next list index instead.

**With no reference,** walk `blind75 #1, #2, ...` with `catalog query` and take the first index
that resolves to a record and whose scaffold reports `solution_existed: false`. If you reach an
index with no record, stop there and use the builder flow above, warning about the spoiler.

**Scaffold, and reject already-practised problems:**

```bash
node bin/katana-tools.cjs scaffold problem --slug <slug>
```

If `solution_existed` is `true`, the candidate has solved this before and it is not a fair
interview problem. Say so and move to the next candidate problem. On `compile_error`, show
`detail` and stop.

Do **not** fill the test placeholders yet: their names reveal the required edge cases, and
spotting edge cases is part of what is scored. Tell the user the solution path, and ask them not
to open the test file until the interview ends.
</step>

<step name="I2_START">
Take the start time:

```bash
date -u +%s
```

Keep the number in your working context. Append the selection, tagged as an interview:

```bash
node bin/katana-tools.cjs state append --type problem_selected --problem <slug> --patterns <pattern> --json '{"ref":"<reference or blind75 #n>","source":"interview"}'
```

Then open as an interviewer would, in the interview language: one sentence of greeting, the
timebox and that it is checked between turns, and that you would like them to think out loud.
Then present the problem from `restatement`, `signature`, and the record's `url` for reference.
**Do not mention the pattern, the difficulty, or any edge case.** End with: "Take a moment, and
feel free to ask clarifying questions before you start."
</step>

<step name="I3_DISCUSS">
The candidate clarifies and proposes an approach. Answer clarifying questions only from
`constraints` and `signature`; if the record does not settle it, pick the most common
interpretation and state it as the interviewer's decision.

When they propose an approach, ask for its time and space complexity if they did not state it.
If it is not optimal compared with `optimal_time` / `optimal_space`, do not say so; ask "Can we
do better?" once. Accept their decision to code a slower approach and note it for scoring.

Note silently, for `I6_SCORE`: did they ask clarifying questions, state an approach before
coding, state complexity, and raise edge cases themselves (compare against
`required_edge_cases`).

When they start coding, say they can code in their IDE at the solution path and tell you when
they want to run it or are done.
</step>

<step name="I4_CODE">
At every turn boundary from here on, run `date -u +%s` and compute elapsed minutes.

- At about 2/3 of the timebox, say how much time is left, once.
- At the timebox, say time is up and ask them to wrap up in their next message. Anything after
  that is recorded as overtime, not refused.

"Run it" requests: run `node bin/katana-tools.cjs test <slug>` and report only the mechanical
counts and the first failure message, as an interviewer looking at a terminal would. While the
placeholders are unfilled, every test fails with `TODO`; tell them the tests are placeholders and
that they should walk you through a test case by hand instead, which is what a real interviewer
asks for. Do not interpret or fix their code.
</step>

<step name="I5_FOLLOWUPS">
When they say they are done (or time is up):

1. Ask them to walk through one example by hand, and which edge cases they would test.
2. Ask the time and space complexity of the code as written, if not already stated for the final
   code (the same ask-first-then-reveal shape `session.md`'s `S7_VERIFY` sealed-commitment protocol uses
   — here the "reveal" is the blind reviewer at `I6_SCORE` plus the debrief at
   `I7_DEBRIEF`, never the interviewer's own opinion stated earlier).
3. Ask **one follow-up and one extension**, chosen to fit the problem: e.g. a constraint change
   (input does not fit in memory, input is a stream, input is sorted, values are huge), a
   variation (return all pairs instead of one, k instead of 2), or a production angle a senior
   Java engineer would get (thread-safety, how you would expose it as a service, what you would
   log). Let them answer in prose; do not require code.

Now fill the test placeholders exactly as `session.md`'s `S4_SCAFFOLD` describes (real assertions
from `signature` and `constraints`, with the `Edit` tool), and add the same
differential_random_<n>_cases randomized differential test S4_SCAFFOLD describes (a seeded
~200-case brute-force comparison, reporting only the first failing input), then run the tests
once:

```bash
node bin/katana-tools.cjs test <slug>
```

Append it:

```bash
node bin/katana-tools.cjs state append --type test_run --problem <slug> --json '{"verdict":"<verdict>","tests":<n>,"failures":<n>,"errors":<n>,"skipped":<n>}'
```

Take the end time with `date -u +%s`. The interview is over; tell the candidate so, in the
interview language.
</step>

<step name="I6_SCORE">
**Code dimensions: blind review.** Write the test output to
`state/scratch/test-<slug>-<timestamp>.json` with `Write`, then spawn `katana-code-reviewer`
exactly as `session.md`'s `S8_REVIEW` does: a `<required_reading>` block of exactly three input
paths plus the rubric path and the cost-reference path, the literal line "You are receiving
paths only. Do not request conversation context.", and nothing about the interview. Take its
verdict and its `correctness`, `complexity`, `idiomatic_java` levels unchanged.

**Communication: score it yourself** against `interview-rubric.md`, one level per sub-dimension,
each with a short quote or paraphrase of what the candidate said as evidence. A level without
evidence is not allowed; if there is no evidence, the level is the rubric's level for "absent".

**Signal:** derive it from the table in `interview-rubric.md`. Never average levels into a number.

Append:

```bash
node bin/katana-tools.cjs state append --type interview_scored --problem <slug> --patterns <pattern> --json '{"verdict":"<PASS|FAIL|NOT-VERIFIED>","dimensions":{"correctness":<1-5>,"complexity":<1-5>,"idiomatic_java":<1-5>},"communication":{"clarification":<1-5>,"approach":<1-5>,"thinking_aloud":<1-5>,"testing":<1-5>},"signal":"<strong_hire|hire|lean_no|no_hire>","hint_requests":<n>,"duration_sec":<n>,"timebox_min":<n>,"overtime_sec":<n>,"lang":"<en|es>"}'
```

```bash
node bin/katana-tools.cjs state recompute
```
</step>

<step name="I7_DEBRIEF">
Switch to the user's normal language and give a short debrief, in this order:

1. The signal, and the one or two pieces of evidence that drove it.
2. The test verdict and the reviewer's three levels, with its citations.
3. Communication: the weakest sub-dimension and one concrete thing to do next time.
4. If the interview was in English, up to three phrases the candidate could have used at the
   moments they hesitated (e.g. "Let me make sure I understand the constraints...", "The
   brute-force approach would be..., which is O(n^2); we can improve that by...").
5. Only now, the pattern and the optimal approach in two or three sentences, and a pointer to
   `/katana-session <slug>` if they want the full lecture.

Then commit in the data repo, using the concrete `data_repo` path from
`node bin/katana-tools.cjs paths show` substituted into the command (never a shell variable,
never written into a file):

```bash
git -C /abs/path/to/data-repo add practice state
```

```bash
git -C /abs/path/to/data-repo commit -m "interview(<slug>): <signal>, <verdict>"
```

If the pre-commit hook rejects it, show its message and fix the content rather than bypassing it.
End the workflow; do not start a tutoring session.
</step>

</process>

<anti_patterns>
- Naming the pattern, a data structure to use, or an edge case before `I7_DEBRIEF`.
- Reading `katana/references/hint-ladder.md` at any point.
- Filling the test placeholders before `I5_FOLLOWUPS`.
- Interviewing on a problem whose solution already existed.
- Calling `session checkpoint` or `session archive`.
- Passing anything from the conversation to `katana-code-reviewer`.
- Showing the user a percentage or an averaged score.
</anti_patterns>
