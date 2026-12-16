# Keeping an LLM tutor honest: four guardrails and what failed

**AI tutors are bad at teaching DSA, and not because they are dumb.** When I practised LeetCode
with a chat assistant, it made mistakes, buried the useful part in text I didn't need, or handed
me the answer before I had earned it. Katana keeps the assistant but moves the rules out of the
conversation and onto disk, where they cannot be talked around.

<a id="hint-gate"></a>
## The hint gate — can't skip to the answer

**Why it exists**
**Asking the AI is too easy.** You tell yourself you already know the answer and you are just
being lazy, but every time you ask instead of think, your brain skips the exercise, and skipped
exercise atrophies. The gate makes the next hint cost a real attempt.

**The mechanism** (excerpt pulled 2026-12-10 from `bin/lib/hints.cjs:79-99`)
```js
function findEvidence(cur, rungRaisedAtMs) {
  // Evidence kind 1: a test_run event for this problem with ts > rung_raised_at.
  const state = require('./state.cjs');
  const events = state.readEvents();
  const testRuns = events.filter((e) => e.event === 'test_run' && e.problem === cur.problem);
  for (let i = testRuns.length - 1; i >= 0; i--) {
    const e = testRuns[i];
    const ts = Date.parse(e.ts);
    if (!Number.isNaN(ts) && ts > rungRaisedAtMs) {
      return { kind: 'test_run', at: e.ts };
    }
  }

  // Evidence kind 2: the solution file's mtime is newer than rung_raised_at.
  const solutionPath = cur.files && cur.files.solution;
  if (solutionPath && fs.existsSync(solutionPath)) {
    const stat = fs.statSync(solutionPath);
    if (stat.mtimeMs > rungRaisedAtMs) {
      return { kind: 'solution_mtime', at: new Date(stat.mtimeMs).toISOString() };
    }
  }

  return null;
}
```

The gate that calls this function re-checks itself rather than trusting whatever the model
already believes — the comment at `bin/lib/hints.cjs:202` on the raise path reads:

```js
// Never trust a caller-supplied "it's fine" — re-run the gate internally.
```

**What actually happened**
A real session on `valid-parentheses`, from the event log, three consecutive lines on
2026-12-09:

- `20:06:14` — rung 4 ("pseudocode") is granted, evidence kind `solution_mtime`.
- `20:07:35` — 81 seconds later, a second request at rung 4 is gated. The event log records the
  gate's own refusal text verbatim: *"No attempt recorded since rung 4 was granted at 20:06 —
  modify the solution file or run `katana-tools test valid-parentheses`, then ask again."*
- `20:16:33` — ten minutes later, rung 5 ("code") is granted, with fresh `solution_mtime`
  evidence — the user had actually gone back and touched the file.

A second, earlier data point: on `two-sum`, 2026-10-08, a rung-2 request was gated 36 seconds
after rung 2 had just been granted.

Across the log's 14 `hint_used` events, 5 carry a `jumped_from` / `skipped` pair — the ladder is
used non-linearly in practice (a stuck session can ask to skip straight to "sketch the
approach" from "leading question", for example), which the gate allows as long as the disk
evidence is there.

**What's still open**
**It can be gamed.** It was never meant to be incorruptible. It is support, not enforcement;
what you get out of it still depends on the student.

<a id="test-verdict"></a>
## The test verdict — model can't declare it correct

**Why it exists**
**A model is biased toward congratulating you.** It tends to confirm whatever you tell it,
including "my code works". JUnit has no such bias, so the verdict comes from the test run and
never from the model.

**The mechanism** (excerpt pulled 2026-12-11 from `bin/lib/maven.cjs:117-141`)
```js
// ─── Verdict mapping ────────────────────────────────────────────────────
//
// The one place a verdict is produced. There is no code path from
// tests === 0 to PASS. The grader seeing zero failures and saying "correct"
// on a run that never executed is the worst failure in this system.
// Both timeout branches are evaluated before the
// compile-error branch, because mapping a timeout to
// NOT-VERIFIED/compile-error is actively misleading.
//
// fork-timeout means surefire killed its own forked JVM: the primary
// mechanism, which leaks nothing. maven-hung means the Node-level backstop
// fired because `mvn` itself never got as far as owning a fork (dependency
// resolution, a wedged JVM) — this carries a real, bounded orphan risk that
// fork-timeout does not, so the two reasons must never be conflated.
function decideVerdict({ exitCode, parsed, dumpPresent, mavenTimedOut }) {
  if (!parsed.present) {
    if (mavenTimedOut) return { verdict: 'TIMEOUT', reason: 'maven-hung' };
    if (exitCode !== 0 && dumpPresent) return { verdict: 'TIMEOUT', reason: 'fork-timeout' };
    if (exitCode !== 0) return { verdict: 'NOT-VERIFIED', reason: 'compile-error' };
    return { verdict: 'NOT-VERIFIED', reason: 'no-report' };
  }
  if (parsed.tests === 0) return { verdict: 'NOT-VERIFIED', reason: 'zero-tests' };
  if (parsed.failures > 0 || parsed.errors > 0) return { verdict: 'FAIL', reason: 'assertions-failed' };
  return { verdict: 'PASS', reason: 'all-passed' };
}
```

Two supporting details that make the mapping hold in practice, not just on paper: the stale
surefire report is deleted *before* every run (`bin/lib/maven.cjs:97-103`), so a previous run's
green report can never be misread as this run's verdict; and the verdict value itself is frozen
to exactly `['PASS', 'FAIL', 'NOT-VERIFIED', 'TIMEOUT']`. A fourth value joined the other three
because a solution whose running time grows exponentially used to hang the test run with no
limit at all and no artifact left behind to read. The wall-clock limit is Maven's own
(`-Dsurefire.timeout`, default 120 seconds, configurable), chosen over killing the process from
Node because Node can only kill the direct child process it spawned and would leak the forked
test JVM underneath it. The signal that a run timed out is, like every other verdict here, a
file surefire leaves behind in the reports directory — never a string on standard output — for
the same reason the pass/fail verdict has always come from the report file rather than from
console text. The blind reviewer deliberately collapses `TIMEOUT` to `NOT-VERIFIED`: the
mechanical layer distinguishes a hung run from an unverifiable one, but the judgement layer does
not, because there is no trustworthy evidence either way.

**What actually happened**
There is no zero-test occurrence anywhere in the event log — every one of the log's 9 `test_run`
events comes from a session that actually executed tests. So this guardrail's evidence is not a
field incident; it is a **deliberate reproduction**, built permanently as a test:
[`test/maven-verdict.test.cjs`](../test/maven-verdict.test.cjs). It scaffolds a real problem,
overwrites the generated test class so it declares zero `@Test` methods, runs
`katana-tools test <slug>` for real, and asserts the verdict is `NOT-VERIFIED` — never `PASS` —
on a run that compiled cleanly but executed nothing. Anyone can run it themselves with
`node --test test/maven-verdict.test.cjs`. The companion reproduction in the same file, "a
spinning solution reports TIMEOUT/fork-timeout, and a later passing run does not", scaffolds a
solution that loops forever, runs it for real, and asserts the verdict comes back `TIMEOUT` and
never `PASS` — and that a later, real, passing run on the same problem is unaffected by the
earlier hang.

**What's still open**
**It trusts surefire's report files completely.** If a test framework misreported, Katana would
believe it. That is a dependency I chose on purpose: I would rather trust JUnit than a model.

<a id="blind-reviewer"></a>
## The blind reviewer — coach doesn't grade itself

**Why it exists**
**To avoid bias.** The agent that coached you through a problem should not be the one that
grades it.

**The mechanism** (excerpt pulled 2026-12-10 from `.claude/agents/katana-code-reviewer.md:19-36`)
```
<role>
You are the Katana code reviewer. You judge one Java solution against its mechanical test result
and its curated catalog record.

Spawned by `katana-session` at S8_REVIEW. You return a verdict as text. You write no files.
...
You receive exactly three input paths - the solution file, the test-result JSON, the catalog
record - plus two reference paths that are your own tools, not inputs:
`katana/references/review-rubric.md` and `katana/references/java-operation-costs.md`, the fifth
path. Nothing else. No conversation content, ever. You have no access to the tutoring
conversation, you do not know how many hints were given, and you must not ask for that
information. This is deliberate: a reviewer who knows the student was helped inflates the grade.
Your blindness is the feature.
</role>
```

The blindness isn't just a stated intention — it's enforced by a literal denylist at the prompt
boundary (`.claude/agents/katana-code-reviewer.md:83-101`), which explicitly names and rejects:

- "hint depth, or any statement of how many hints were given"
- "the hint transcript, or any excerpt of it"
- "any conversation excerpt from the tutoring session"
- "any statement of how much help the user received"

If any of those somehow appears in the reviewer's prompt, its own instructions tell it to say so
and ignore it, and proceed from only the three input paths plus its own rubric.

**What actually happened**
The reviewer has run for real 11 times (`review_recorded` events in the log). The strongest
honest thing to say about this guardrail is about how its own calibration was checked — and
that calibration is no longer the six same-agent proxy runs this section used to describe.
Measured, not asserted: see [`docs/EVALS.md`](EVALS.md) for the real evaluation harness — forty
independent `claude -p` spawns across eight fixture cases, five runs each, with published
agreement and accuracy tables and their denominators.

**What's still open**
Open items, if any, are tracked in `docs/EVALS.md` itself rather than duplicated here, so this
section and that one can't drift out of sync again.

<a id="event-log"></a>
## The event log — history survives compaction

**Why it exists**
**Conversation memory fills up fast**, and what falls out of it is either lost for good or
replaced by something the AI hallucinates. Disk does neither.

**The mechanism** (skimmed 2026-12-10 from `bin/lib/state.cjs`)
```js
/**
 * State — the append-only event log and its derived snapshot.
 *
 * `events.jsonl` is the source of truth: one JSON object per line, appended with no
 * lock and never rewritten. `mastery.json` is a fully regenerable derived cache,
 * written only atomically under the state lock, with the prior version copied to
 * `state/backups/` first.
 */
```

Every session action — a hint granted, a test run, a review recorded, an attempt finished — is
one appended line. Nothing downstream (the mastery bands, the per-problem notes, the progress
report) is itself the record; all of it can be, and sometimes has to be, rebuilt by replaying the
log from the start.

**What actually happened**
Two real incidents, both from replaying the log against what had been written elsewhere.

First, a frontmatter repair (commit `a7834eb`, 2026-12-09) found and fixed three different kinds
of wrongness in three problem notes, all caught by replaying the event log against what the notes
claimed:

1. `linked-list-cycle`'s note claimed `outcome: solved_unaided`, while the log showed three hint
   rungs were actually used on that attempt — a self-flattering error, caught by the log.
2. `valid-parentheses`'s note had `outcome: solved-with-hints` (a hyphen) instead of
   `solved_with_hints` (an underscore) — a typo that would have silently excluded that record
   from any outcome-keyed aggregation.
3. `valid-anagram`'s note had a *verdict* (`PASS`) written into the *outcome* column, conflating
   two columns that mean different things.

The same repair pass also surfaced the honest residue it could *not* fix: the very first
`attempt_finished` event ever written to this log has no `problem` field —
`{"event":"attempt_finished","outcome":"solved_with_hints","max_hint_depth":3,"duration_sec":1200}`
— while every later one has it. A replay-derived repair can't attribute this project's own first
solved problem, because the earliest schema simply didn't carry that field yet. The log did its
job: it refused to invent an attribution it couldn't derive, and in doing so exposed a real
schema gap in its own earliest events.

Second, the generated `knowledge/progress.md` report (last written 2026-12-08) went stale while
the log did not. At the moment it was written, it asserted *"Only one pattern has any recorded
activity: arrays-hashing"* and *"0 solved unaided."* The log at that same moment already held 8
`attempt_finished` events across 5 patterns — arrays-hashing, sliding-window, linked-list
(including one solved unaided), stack, and trees — three of them dated after the report file was
written. The generated view drifted out of date; the append-only log underneath it did not.

**What's still open**
**The log is right, but the views built on it drift.** My progress report went stale, and my
first event is missing its problem name forever. The fix is regenerating views at record time.

## Review mode — re-solving without the answer on screen

**Why it exists**
Re-solving an old problem is the cheapest spaced-repetition there is, but only if the earlier
solution is not sitting in the file. Before review mode, a re-solve through `/katana-session` left
the old file in place.

**The mechanism**
`/katana-review` lists solved problems from the event log, opens a run with `flow: review` written
to `current.json`, and hands over to the normal session loop. At `S4_SCAFFOLD`, `review prepare`
moves the old solution into `practice/archive/` (as `.java.txt`, so it never compiles) and
scaffolds a fresh stub; the tests are reused. After the recall quiz, `S11R_COMPARE` gives a
separate agent the two solutions as `A` and `B` in a random order, comments stripped, with only
`Read` access, so it cannot tell which one is older. `review restore` is a swap that archives the
newer file first: nothing in review mode deletes a solution. See
`katana/references/review-and-followup.md`.

**What's still open**
The comparer is not calibrated the way the code reviewer is (`docs/EVALS.md`); its model is not
pinned for that reason. Legacy events with no `problem` field are attributed only when their
session names exactly one problem, so the very first two-sum attempt appears in the review list
while `mastery.json` still ignores it.

## Recruiter follow-ups — practice that never moves the score

**Why it exists**
Interviewers rarely stop at the first correct answer: "now without sorting", "now in constant
space". That is worth practising, but a harder variation should not drag a pattern's mastery band
down, and an easy one should not inflate it.

**The mechanism**
`/katana-followup` opens a run with `flow: followup`. Each variation gets its own class and test
(`<Class>Followup<Id>`), so the original is never edited and review mode can still put it aside.
The normal hint gate, sealed complexity assessment and blind reviewer run unchanged, fed a
"variant record" shaped like a catalog record. Isolation is structural, not instructed:
`state append` stamps the follow-up's own events, and `readEvents()` drops stamped events, so
every results reader skips them without knowing follow-ups exist. A replay test pins
`mastery.json` as identical with and without a follow-up.

**What's still open**
Variant records are inputs the reviewer calibration never measured, so a follow-up's verdict
carries less evidence than a catalog problem's.

