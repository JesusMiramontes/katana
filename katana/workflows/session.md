<purpose>
Run one DSA problem, end to end, through Katana's adaptive teaching loop: resolve it from the
catalog, restate it with no hints and no pattern label, propose and confirm a session mode,
scaffold a Maven solution and an adversarial test, hint under an on-disk rung ceiling, run the
test, grade it in a structurally blind subagent, write the session note, and commit the problem
in one commit in the private data repo.
</purpose>

<core_principle>
The orchestrator holds the entire conversation, because subagents cannot talk to the user. It
calls the script for every fact and every file, reads a reference at the step that needs it, and
delegates only the two non-interactive jobs — code review and lecture-writing — to subagents. It
computes nothing itself and writes no state file by hand; `node bin/katana-tools.cjs` is the only
writer of anything under `state/`, and `mvn` is invoked only through `katana-tools test`.

**The canonical invocation shape, fixed early and mandatory in every bash block in this
file:**

```bash
node bin/katana-tools.cjs <noun> <verb> [flags]
```

Bare `node`, repo-relative path, one command per Bash call, **no assignment and no `$( )` command
substitution**. `permissions.allow` holds command-PREFIX patterns, so wrapping the canonical
invocation in a variable assignment plus command substitution matches nothing and re-prompts on
every single turn of a 30-plus-turn session — precisely the failure durable permissions exist to prevent. Read
the JSON from the tool result directly. **When the result begins with `@file:`, make a second,
separate Bash call**:

```bash
node bin/katana-tools.cjs read-file /path/returned/after/the/@file:/prefix
```

This rule is stated once here and followed at every step below without restatement.
</core_principle>

<required_reading>
@${CLAUDE_PROJECT_DIR}/katana/references/context-budget.md
</required_reading>

<available_agent_types>
These are the valid Katana subagent types registered in `.claude/agents/`:

- katana-code-reviewer — judges one solution against its parsed test result and catalog record
- katana-lecturer — writes the per-problem session note under the five-section contract
- katana-catalog-builder — drafts a catalog record for a problem not yet in the catalog
- katana-solution-comparer — compares the old and new solutions, blind, in review mode only

Always use the exact name from this list. Do not fall back to `general-purpose` or any other
built-in type.
</available_agent_types>

<process>

<step name="parse_args" priority="first">
Before any context load, classify the raw `$ARGUMENTS` string. It arrives in every shape — a
problem reference never arrives typed, so it is classified here, once, before anything else runs:

- **empty or a next-problem request** — resume if one is in progress, otherwise ask `state read
  --due` for one
- **list and number** — `blind75 #1`, `blind75 1`, `blind75#12`
- **slug** — `two-sum`, `valid-anagram`
- **problem name** — `Two Sum`, `Longest Substring Without Repeating Characters`
- **pattern** — `sliding window`, `arrays-hashing`
- **LeetCode URL** — `https://leetcode.com/problems/two-sum/`
- **a pasted statement** — more than about 200 characters of prose, usually with an `Example` or
  `Constraints:` block recognisable on sight

**Next-problem request:** classify as a next-problem request when the raw `$ARGUMENTS` string is
empty AND no session is in progress (per `S0_INIT`'s existing resume check), OR the string matches
a plain-English "what's next" / "recommend something" / "give me something to practice" phrasing.
An **empty** `$ARGUMENTS` with no in-progress session is no longer ambiguous — it means "recommend
one", not "ask what to work on."

**`--quick` is a modifier, not a shape of its own.** It can accompany any other shape — `blind75 1
--quick`, `two-sum --quick`, or bare `--quick` to resume in quick mode — and is stripped out before
the rest of `$ARGUMENTS` is classified against the shapes above. **An explicit `--quick` is an
immediate user request and skips `S3_MODE`'s auto-proposal entirely** — it does not run the quick
trigger from `katana/references/mode-selection.md` at all. It still respects the first-attempt veto
only as information, never as a block: if the user explicitly asks for quick mode on a pattern with
zero prior finished attempts, say so in one sentence ("you've never finished a `two-pointers`
problem before, but you asked for quick, so: quick mode anyway") and run quick regardless — the
user's explicit request wins over the auto-proposal heuristic.

**Echo the interpretation back in one line before doing anything else** — "Reading that as
blind75 #1" or "Reading that as a pasted problem statement" — so a misparse costs one turn
instead of ten.
</step>

<step name="S0_INIT" priority="first">
Unconditional, no prompt:

```bash
node bin/katana-tools.cjs init session --ref "$ARGUMENTS"
```

If the result begins with `@file:`, read it with a second Bash call:
`node bin/katana-tools.cjs read-file <path>`.

Note the `paths.data_repo` value from the result — it tells you where the user's work is landing,
worth mentioning so they know where to look. Keep it in your own working context; shell state does
not survive between Bash tool calls, so there is nowhere durable to put it even if you wanted to.
`S12_RECORD` resolves the data repo itself and does not need this value. Do not re-derive it, do
not write it into any file in this repo, and do not read it from `.katana.local.json`.

**Flow routing — read `resume.flow` before anything else.** A run's flow is written to disk when
it opens and never changes:

- `session` (or absent) — this workflow, unchanged.
- `review` — this workflow, with the review deltas marked **Review:** at `S1_SELECT`, `S3_MODE`,
  `S3Q_DRILL`, `S4_SCAFFOLD`, `S11R_COMPARE` and `S12_RECORD`. A review is opened by
  `/katana-review`, never from here; here it is only ever resumed.
- `followup` — not this workflow. Tell the user a follow-up is in progress and to run
  `/katana-followup` to resume it, and stop. Never finish a follow-up as a normal session: its
  test class, its record and its "never counts toward mastery" rule all live in
  `katana/workflows/followup.md`.

If `resume.resume` is `true`, **say the pre-rendered `announce` sentence verbatim** and jump
directly to the reported `state`, skipping every step whose token is already in `completed_steps`.
Do not ask whether to resume. **`session resume` reports `quick`; honour it rather than re-deriving
the trigger** — a resumed session's quick-mode decision was already made and checkpointed at
`S3_MODE`, and re-running the proposal here would ask a question the user already answered.

Before jumping, append the resume itself:

```bash
node bin/katana-tools.cjs state append --type session_resumed
```

No checkpoint follows this append — resuming completes no step, and `current.json` already holds
the position, so this is the one `state append` in the workflow deliberately *not* paired with a
checkpoint. The append records which Claude Code session is now driving the katana session — `/clear`
mints a new one, so one katana session can span several transcripts — letting a later per-session
cost report join them all. The command carries no environment-variable expansion of any kind: the CLI reads its own
environment internally, so this stays a plain `node bin/katana-tools.cjs` call with nothing new for
the permission parser to approve.

If it is `false`, append `session_started` and then **checkpoint immediately** — the append and
the checkpoint have to be adjacent, because a crash between them leaves no `current.json`, so the
next invocation reports `resume: false` and appends a second `session_started` into a log whose
entire value is replayability (`resume-protocol.md` carries the same row in its checkpoint table):

```bash
node bin/katana-tools.cjs state append --type session_started
```

```bash
node bin/katana-tools.cjs session checkpoint --state S0_INIT --completed session_started
```

Then continue to `S1_SELECT`.

**A known gap worth naming here, so it is not mistaken for a new bug every session:** `init
session`'s `catalog` field is currently always `null` (a plan-02/03 integration gap tracked in
`deferred-items.md`, not something this workflow can fix). `S1_SELECT` below resolves the catalog
record itself with an explicit `catalog query` call rather than trusting `init`'s `catalog` field
to already be populated.
</step>

<step name="S1A_RECOMMEND">
Entered only when `parse_args` classified the input as a next-problem request and
`S0_INIT` reported `resume.resume: false` — a resumed session skips straight to `S1_SELECT` as
usual.

```bash
node bin/katana-tools.cjs state read --due
```

State the decision in one teacher sentence using the result's `reason` field — "Longest untouched
pattern, so let's work that one" (never the raw JSON). **If `withhold_label` is `true`, do not
name the pattern in this sentence** — say only "a pattern you've practiced before" or
"a new pattern" (using `acquisition`/`obs_solve == 0` to pick the phrasing), and reveal the name
only in the post-attempt lecture at `S9_LECTURE`, exactly as a quiz-withheld answer is revealed
there today. If `withhold_label` is `false`, name the pattern.

Optional recall cue (skippable, never blocking). If `withhold_label` is `false` and this
state read --due result's `obs_solve` is greater than 0 — the same threshold the mastery
engine itself uses to mean "not a cold/unseen pattern" — say one extra line before
continuing: "Quick recall before you start: /katana-quiz <pattern> (or skim <abs path to
pattern chapter>)", with `<abs path to pattern chapter>` composed from the data-repo path
already known from `S0_INIT` as `dataRepo/knowledge/patterns/<pattern>.md`. Skip this line
entirely when `withhold_label` is `true` (naming the pattern here would leak exactly what
the mastery model is withholding) or when `obs_solve` is 0 (nothing exists yet to recall). This line
never blocks the session — it is informational only, said once, with no `AskUserQuestion` and
no wait for a response before continuing to narrow the problem.

Then narrow to one concrete problem:

```bash
node bin/katana-tools.cjs catalog query --ref "<the recommended pattern>"
```

This returns a `problems` drill set (same `matched_by: pattern` shape `S1_SELECT` already
handles). For each candidate slug, run `state read --problem <slug>` and prefer one that comes
back with no record at all (never attempted) over one with a `best_outcome` — do not use the
pattern's `evidence` array for this check, since `state read --patterns` caps `evidence` at the
3 most recent attempts and can make an already-solved problem look untouched. Falling back to the
least-recently-touched if every candidate has been attempted. Set
`$ARGUMENTS` (in your own working context, never assigned via the shell) to that slug's reference and
continue straight into `S1_SELECT` exactly as if the user had typed it — **do not append
`problem_selected` here.** `S1_SELECT`'s own append below is where this lands, with
`source: "recommended"` instead of `list`/`slug`/`pattern`/`title` (`ref: "state read --due"`).

**No checkpoint of its own.** This step flows straight into `S1_SELECT`, reusing its own
checkpoint call — do not add a second `session checkpoint --state S1A_RECOMMEND` call.
</step>

<step name="S1_SELECT">
Resolve `$ARGUMENTS` to exactly one catalog record:

```bash
node bin/katana-tools.cjs catalog query --ref "$ARGUMENTS"
```

State which `matched_by` rule fired (`list`, `url`, `slug`, `pattern`, or `title`) in one line.

- **If `matched_by` is `pattern`,** the result carries a `problems` drill set, not one record.
  Present the problem list as plain text and let the user pick one, then re-run `catalog query`
  with the chosen slug.
- **If `found` is `false` and `suggest_author` is `true`**, spawn `katana-catalog-builder`
  (see `<available_agent_types>`). Show the returned fenced JSON block and its `Uncertain:` list to
  the user as text, take an approval or an edit, then the orchestrator — never the agent — runs:

  ```bash
  node bin/katana-tools.cjs catalog upsert --slug <slug> --json '<the approved record>'
  ```. The agent never writes; only the orchestrator calls `upsert`, and only after approval.

  When the miss came from a list reference (`blind75 #N`), the query result also carries `slug`,
  `list`, `index` and `suggested_pattern`. Pass all four to the builder so the draft uses that
  exact slug, `"lists": { "<list>": <index> }`, and the suggested pattern first in `patterns`.

**Stated once here and not restated at every site below: the slug and pattern carried by every
per-problem append come from `session resume`, never from memory** (house rule 3).

**Review:** when `flow` is `review`, append `problem_selected` with `{"ref":"<slug>","source":"review"}`.

Append `problem_selected` with `{"ref":"...","source":"<matched_by>"}` — **except when this step
was entered from `S1A_RECOMMEND`**, in which case `source` is `"recommended"` and `ref` is
`"state read --due"` instead of the normal `matched_by`/`$ARGUMENTS` pair:

```bash
node bin/katana-tools.cjs state append --type problem_selected --problem <slug> --patterns <pattern> --json '{"ref":"<ref>","source":"<matched_by>"}'
```

Checkpoint:

```bash
node bin/katana-tools.cjs session checkpoint --state S1_SELECT --completed problem_selected
```
</step>

<step name="S2_PRESENT">
Read `katana/templates/problem-presentation.md` and render it from the
catalog record's structured fields only (`title`, `difficulty`, `restatement`, `signature`,
`constraints`, `url`). **Check the rendered message for the pattern name and for any of
`optimal_time`, `optimal_space`, `required_edge_cases`, or `common_wrong_approaches` before
sending it** — those four fields are the grader's anchors, and none of them may appear in the
presentation. Offer the URL for exact wording; do not reproduce the original statement from
memory.

**If the user pasted a statement instead**, write it to
`state/scratch/pasted-<slug>-<timestamp>.md` with the `Write` tool — which is compliant, because
`state/scratch/` is the write-through exception CLAUDE.md house rule 1 names explicitly: its
guarantee is "never committed" rather than "never hand-edited." Point at house rule 1 for the
authoritative protected-path list; do not restate it here. Append `statement_fetched` with
`{"source":"user-pasted","scratch_path":"..."}`:

```bash
node bin/katana-tools.cjs state append --type statement_fetched --problem <slug> --json '{"source":"user-pasted","scratch_path":"<path>"}'
```

and run from that text instead of the catalog restatement.

Checkpoint:

```bash
node bin/katana-tools.cjs session checkpoint --state S2_PRESENT --completed presented
```
</step>

<step name="S3_MODE">
Follow `katana/references/mode-selection.md` (already loaded) — its table is
now band-based. Gather mastery bands, not raw evidence — the mastery model computes a
band per pattern:

```bash
node bin/katana-tools.cjs state read --patterns
```

```bash
node bin/katana-tools.cjs state read --problem <slug>
```

**Review:** when `flow` is `review`, propose `attempt` with the evidence "you've solved this
before, so: attempt from a fresh file", still confirmed by the same `AskUserQuestion`; the user
may override it like any other proposal. The quick-mode trigger below still applies.

Use `init`'s `pattern_history` plus these two projections as the evidence. State the decision with
the evidence inline, in one sentence a teacher would say — "nothing logged against
sliding-window, so: teach, then you code" — then one `AskUserQuestion`, `header: "Mode"` (4
characters), 2 to 4 options drawn from the four mode words. **Open with no menu**: the sentence
states a decision first; the question confirms it, it does not ask "what would you like to do?"

**The quick-mode decision — evaluated here, with no new CLI verb.** Reuse the two
`state read` calls above and the `catalog query` record already loaded at `S1_SELECT`/`S2_PRESENT`
for `difficulty`; add no third call. **If `$ARGUMENTS` carried an explicit `--quick`** (`parse_args`
above), skip the trigger entirely and run quick because the user asked — say so in one sentence,
honouring the first-attempt veto only as information per `parse_args`'s rule. **Otherwise**, follow
`katana/references/mode-selection.md`'s `### Quick mode` trigger in order: the first-attempt veto
first (`obs_solve == 0` on any pattern blocks the proposal outright), then trigger (a) — every
pattern's band is `independent` or `durable` — then trigger (b) — `difficulty` is `easy`
(case-insensitive) and every pattern has `obs_solve >= 1`. When the trigger fires, state the quick
decision with its evidence in the **same** teacher's sentence before asking anything — e.g.
"you're durable on two-pointers and this one's easy, so: quick mode — attempt, short lecture, one
recall question" — and fold the quick confirmation into the **existing** `AskUserQuestion` rather
than adding a second dialog (`header: "Quick"` (5 characters) only if a genuinely separate question
is needed). When no trigger fires, say nothing about quick mode and proceed as today.

On confirmation, append `mode_selected` — `quick` is always present, `true` only when quick mode
was proposed/requested and accepted, `false` otherwise (never omitted, so `--session-stats` can
classify the session rather than bucketing it `unclassified`):

```bash
node bin/katana-tools.cjs state append --type mode_selected --problem <slug> --json '{"mode":"<m>","evidence":"<the sentence you said>","quick":true}'
```

On a change, append `mode_overridden` instead, with the same always-present `quick` key:

```bash
node bin/katana-tools.cjs state append --type mode_overridden --problem <slug> --json '{"mode":"<new>","from":"<old>","quick":false}'
```

Checkpoint, carrying the flag so quick mode survives a `/clear`:

```bash
node bin/katana-tools.cjs session checkpoint --state S3_MODE --mode <m> --quick <true|false> --completed mode_selected
```

State here, once, that a mode word (`teach`/`quiz`/`attempt`/`reveal`) appearing in any later
message — at any step, not only here — is an override and is handled wherever it appears, with the
same `mode_overridden` append. **A later override out of quick mode must append `mode_overridden`
with `"quick": false` and re-checkpoint with `--quick false`**, in that same turn, so the event log
and `current.json` cannot disagree about whether the session is running quick.

Its exit transition: continue to `S3Q_DRILL`.
</step>

<step name="S3Q_DRILL">
**Review: skip this step entirely when `flow` is `review`** — asking which approach fits a problem
the user has already solved measures nothing, and it would still append `quiz_graded`. Continue
to `S4_SCAFFOLD`.

**Skip entirely if `completed_steps` contains
`drilled`** — re-running this step would append a second quiz event and double-count a recall
signal for a question the user has already been asked.

**Read `katana/references/quiz-authoring.md` with the `Read` tool at the top of this step, every
single time you enter it.** It is deliberately absent from the skill's `<execution_context>`, for
the same instruction-decay reason `hint-ladder.md` is read at `S6_HINT` rather than `@`-loaded.

**The question shape.** One `AskUserQuestion`, `header: "Approach"` (8 characters, inside the
12-character limit), 2 to 4 options. The key is `record.patterns[0]`; the three distractors are
other pattern names from `node bin/katana-tools.cjs catalog patterns`, chosen as plausible for
this problem's shape. Never author an `Other` option — the UI adds that row (see
`katana/references/mode-selection.md`; not restated here). Randomise which option is correct.

**The withholding rule, phrased as an obligation and stated in full here because it is the step's
single most important behaviour**: Say out loud, before or as you ask, that you are not
going to reveal whether the answer is right yet, and why: naming the technique now would hand over
hint-ladder rung 2 before the user has written a line, outside the on-disk gate. Record the
answer. Reveal the correct answer at `S9_LECTURE`, where the pattern label is already welcome. A
correct answer is the user's own knowledge and does not raise the ceiling. A wrong answer reveals
nothing and does not raise the ceiling. **This step never runs `hint raise` or `hint can-raise`
and never appends a `hint_used` event.**

**Size the drill from the mode selected at `S3_MODE`.** The mode determines the **question
count and nothing else** — same step, same `drilled` token, same withholding rule, same `entry`
value (`discrimination`), same single append, same single checkpoint:

- when `mode` is `quiz`: 3 to 4 MCQs in **one** `AskUserQuestion` call (the documented maximum),
  spanning the kinds whose keys are available pre-code — approach-selection from
  `record.patterns[0]`, complexity-with-traps from `record.optimal_time`, and edge-case-in-a-snippet
  from `record.required_edge_cases` with the snippet composed from `record.signature` and
  `record.constraints` only, never from a pasted statement;
- for **every other mode**: the single approach-selection question above.

`asked` and `correct` in the append reflect the real counts and `kinds` lists each kind used, so the
payload distinguishes the two forms without a second event type.

**The invariant, stated plainly because this is where an implementer will be tempted to add a
second pass:** the step is entered exactly once on every session, in every mode. There is no
re-entry, no `S4_SCAFFOLD` branch back into it, and no second `drilled` append. The rules (drill after
restatement, before the scaffold; quiz mode = a longer drill, then the normal attempt)
are both satisfied by one linear pass.

The append, with `entry` `discrimination`:

```bash
node bin/katana-tools.cjs state append --type quiz_graded --problem <slug> --patterns <pattern> --json '{"entry":"discrimination","kinds":["approach"],"asked":1,"correct":<0|1>,"key_sources":["catalog:patterns"]}'
```

The checkpoint:

```bash
node bin/katana-tools.cjs session checkpoint --state S3Q_DRILL --completed drilled
```

**The ordering rule, stated because it is the whole reason the step sits here.** `S3Q_DRILL` runs
once, from `S3_MODE`'s exit; once `S4_SCAFFOLD` has written the files the drill is behind you and
nothing re-enters it. It sits after `S3_MODE` rather than immediately after `S2_PRESENT` because it
has to size itself from the selected mode, and `bin/lib/session.cjs`'s monotonic-forward guard
silently discards a `--state` whose `STATES` index is lower than the one already recorded — so
re-entering a drill indexed before `S4_SCAFFOLD` would drop the checkpoint's state while still
adding `drilled` to `completed_steps`, and a `/clear` mid-drill would resume at `S4_SCAFFOLD` with
the drill marked done and silently skipped. It still satisfies the drill ordering: restatement happens at
`S2_PRESENT` and the scaffold at `S4_SCAFFOLD`, so the drill is after the restatement and before the
scaffold either way.

Exit transition: continue to `S4_SCAFFOLD`.
</step>

<step name="S4_SCAFFOLD">
**Skip entirely if `completed_steps` contains `scaffolded`** — re-running this step
would overwrite the user's in-progress solution (`resume-protocol.md`'s idempotence table).

```bash
node bin/katana-tools.cjs scaffold problem --slug <slug>
```

**Review:** when `flow` is `review`, run this instead of `scaffold problem`. It puts the old
solution aside (into the data repo's `practice/archive/`, as `.java.txt` so Maven never compiles
it), scaffolds a fresh file, keeps the existing test file, and returns the same shape plus
`archived`. It is safe to re-run after a crash. Tell the user only that their earlier solution is
put aside — never its contents:

```bash
node bin/katana-tools.cjs review prepare --slug <slug>
```

On `compile_error`, show the `detail` field and stop — do not hand the user broken generated code.
When `offending_files` names a file other than this problem's, say so: another file in the shared
workspace is broken and has to be fixed first. (`review prepare` has already put the old solution
back in that case.)

**Fill only what is missing.** The result reports `placeholders_remaining` (count of
`fail("TODO: assert` placeholders in the test file) and `has_differential`. When
`placeholders_remaining` is 0, skip the placeholder filling below; when `has_differential` is
`true`, skip the differential test below — a second `differential_random_*` method would not
compile. This is what makes a re-solve, a review and a resume after a crash all safe.

Then **fill the test placeholders**: the scaffold writes one `fail("TODO: assert - <case>")` per
`required_edge_case`. Replace each with a real assertion derived from the catalog record's
`signature` and `constraints` using the `Edit` tool. Re-running `scaffold problem --slug <slug>`
is **not** how you verify the placeholders are real — it will not overwrite the existing files.
Instead, run `test <slug>` once and expect `FAIL`, which proves the tests actually execute and are
adversarial:

```bash
node bin/katana-tools.cjs test <slug>
```

Then add one differential test, alongside the edge-case tests, in the same *Test.java file
using the Edit tool: a method named differential_random_<n>_cases that (a) implements a
naive/brute-force reference solution as a private method or nested helper inside the test
class, derived from the catalog record's restatement and signature -- correctness over
elegance, not a second production implementation; (b) generates roughly 200 small random
inputs respecting the record's constraints field, seeded deterministically (new Random(42) or
equivalent) so the test is reproducible across runs; (c) asserts the solution's output matches
the brute-force reference for every generated input; (d) on failure, reports only the first
failing input, not all 200. This is ordinary JUnit content written into the generated test
file -- it runs under the same `test <slug>` call already used in this step, not a separate
checker, and touches no file under bin/lib/ (CLAUDE.md's "no programmatic problem checker"
constraint is unaffected: this is test content the tutor authors by hand, the same mechanism
as the edge-case placeholders). It will fail along with the edge-case placeholders when run
now, since the solution is not yet implemented -- that is expected, and it is exercised for
real the next time `test <slug>` runs, at S7_VERIFY.

Tell the user the two file paths (solution, test) and that they code in their own IDE from here.

Append `scaffolded`:

```bash
node bin/katana-tools.cjs state append --type scaffolded --problem <slug> --json '{"solution":"<path>","test":"<path>","fqcn":"<fqcn>"}'
```

Checkpoint **with `--files`** — this is not optional:

```bash
node bin/katana-tools.cjs session checkpoint --state S4_SCAFFOLD --completed scaffolded --files '{"solution":"<the returned solution path>","test":"<the returned test path>"}'
```

`scaffold problem` returns those two paths but never writes state, and `session checkpoint
--files` is the only writer of `current.json.files`. Omitting it leaves the hint gate's
`solution_mtime` evidence kind permanently unreachable — a recorded test run would become the only
way to earn a rung, which is materially stricter than the gate strictly requires — and leaves the resume brief's
`files` field empty, degrading the resume criterion.

The next step depends on the mode confirmed at `S3_MODE`, named explicitly so an implicit
trailing sentence cannot again let a mode silently do nothing (RESEARCH Pitfall 6):

| mode | next step |
|---|---|
| `teach` | `S4T_TEACH`, then `S5_ATTEMPT` |
| `quiz` | `S5_ATTEMPT` — the longer drill already ran at `S3Q_DRILL`, before the scaffold |
| `attempt` | `S5_ATTEMPT` |
| `reveal` | `S4T_TEACH`, then `S5_ATTEMPT` |

**There is deliberately no `S4_SCAFFOLD` -> drill routing.** `quiz` mode's extra questions are
sized at `S3Q_DRILL` from the mode the user just selected, so by the time `S4_SCAFFOLD` runs the
drill is already complete and `drilled` is already in `completed_steps`. A row here pointing back
at the drill would be a backward transition the state guard discards — which is the defect this
table exists to remove rather than relocate.

Every mode reaches `S5_ATTEMPT`: a mode that ends a session with no solve signal would strand the
mastery model, and coding-free recall is reserved for the separate `/katana-quiz` entry point.
</step>

<step name="S4T_TEACH">
Fires only when the confirmed mode is `teach` (propose-then-confirm already got
the user's consent to being taught before coding — no separate confirmation is needed here).
**Skip entirely if `completed_steps` contains `taught`** — re-entering this step on resume would
re-teach and silently re-raise an already-granted ceiling.

This runs **after** `S4_SCAFFOLD`, never before: the hint gate at the next step needs disk
evidence since the ceiling was last set, and scaffolding's own file-write is exactly that
evidence. Running this before scaffolding would have nothing to point at and the gate would
wrongly refuse the one rung-raise `teach` mode is entitled to.

1. Read `katana/references/hint-ladder.md` with the `Read` tool (same re-injection rule as
   `S6_HINT` — teaching content is still hint-ladder content and the declaration discipline
   applies here too).
2. Say a short, structured lecture **capped at the rung-3 shape** (`sketch-the-approach`): name the
   technique or data structure (rung 2's content) and state the invariant and the shape of the
   loop, in prose, with no pseudocode and no Java (rung 3's content, verbatim cap — do not drift
   into rung 4 pseudocode or rung 5 code; the user still writes and discovers the implementation
   themselves). Ground it in the catalog record's fields, never in the solution file — the point
   is to teach the problem's pattern, not to pre-solve it.
3. Record the jump mechanically, the same gate-respecting call `S6_HINT` would use, just invoked
   proactively instead of on request:

   ```bash
   node bin/katana-tools.cjs hint can-raise --problem <slug>
   ```

   This should return `allowed: true` on `solution_mtime` evidence from the scaffold write. If it
   returns `false` here, something is wrong with the scaffold step or the clock — stop and say so
   rather than forcing the jump.

   ```bash
   node bin/katana-tools.cjs hint raise --to 3 --jump --problem <slug>
   ```

   `hint raise` appends the `hint_used` event itself, with `jumped_from` and `skipped` recording
   that rungs 1-2 were granted by teaching rather than by escalation — do not append a second
   event.

Checkpoint:

```bash
node bin/katana-tools.cjs session checkpoint --state S4T_TEACH --completed taught
```

Then continue to `S5_ATTEMPT`.
</step>

<step name="S5_ATTEMPT">
The user codes outside Claude entirely — this step is a wait state. Recognise three
signals in whatever the user says next:

- "run it" / "test it" / any request to verify → go to `S7_VERIFY`
- a plain-English ask for help, **including a bare one-word "help" or "stuck" with no
  surrounding sentence** ("I'm stuck", "help", "stuck", "give me something", "what pattern is
  this") → go to `S6_HINT`. **Never answer a help/stuck utterance with no reply at all.** If the
  exact wording does not cleanly match any example above but plainly asks for assistance, still
  go to `S6_HINT` rather than guessing it means nothing; on genuine ambiguity, say so in one
  sentence and offer an explicit 3-option menu -- hint, run the test, or reveal the solution --
  rather than producing an empty turn.
- a mode word → an override, handled inline as described at `S3_MODE`, then return here

Checkpoint `--next "<what the user is working on>"` whenever the conversation turns, so a
compaction mid-think lands correctly:

```bash
node bin/katana-tools.cjs session checkpoint --state S5_ATTEMPT --next "<short description>"
```
</step>

<step name="S6_HINT">
**Read `katana/references/hint-ladder.md` with the `Read` tool at the top of
this step, every single time you enter it.** It is not `@`-loaded in this skill or this
workflow's `<required_reading>`, deliberately — this is the structural hint-blindness guarantee a
future `katana-interview` entry point depends on, and re-reading it
here is also the countermeasure against instruction decay across a 30-to-80-turn session.

Then follow its six rules exactly:

1. `hint show` to get the ceiling and the `declaration` string:

   ```bash
   node bin/katana-tools.cjs hint show --problem <slug>
   ```

2. Say the `declaration` **before** the hint, every time, with no exception for "obviously" low
   rungs.
3. Read the user's current solution file before composing the hint content — its path is
   `current.json.files.solution`, written by `session checkpoint --files` at `S4_SCAFFOLD`. Use
   what is actually in the file (what the user has already got right, where a partial attempt
   diverges from a working approach, what is missing) to tailor the hint's wording, staying
   strictly at or below the rung declared in step 2. This is the only thing that changes about the
   hint between two users at the same rung — the rung ceiling, the gate, and the jump mechanics
   below are untouched.
4. On an escalation ask, run the gate:

   ```bash
   node bin/katana-tools.cjs hint can-raise --problem <slug>
   ```

   On `allowed: false`, relay the returned `reason` as coaching and stay at the current rung — do
   not argue with the gate. On `allowed: true`, run:

   ```bash
   node bin/katana-tools.cjs hint raise --problem <slug>
   ```

   `hint raise` appends the `hint_used` event itself — **do not append a second one.**
5. **Re-read `katana/references/hint-ladder.md` again before composing the hint**, every
   time a raise succeeds.
6. A rung-5 jump ("just show me") needs one confirmation — name the rungs being skipped and that
   it will be recorded as a rung-5 reveal — then:

   ```bash
   node bin/katana-tools.cjs hint raise --to 5 --jump --problem <slug>
   ```.

Advance a rung after at most two consecutive content-free questions, and name the budget out loud
— the interrogation cap from `hint-ladder.md`.

Checkpoint after each hint:

```bash
node bin/katana-tools.cjs session checkpoint --state S6_HINT
```

Return to `S5_ATTEMPT`.
</step>

<step name="S7_VERIFY">
Run the one relevant test class:

```bash
node bin/katana-tools.cjs test <slug>
```

Report the four counts (`tests`, `failures`, `errors`, `skipped`) and `first_failure` plainly,
**before any assessment** — mechanical results first, assessment second.
If `java_warning` is present, relay it once and point at `/katana-setup`; do not let it block the
rest of this step.

**On `verdict: "TIMEOUT"`** — say so explicitly, before anything else, in one short message:
the test run was killed after `<N>` seconds without finishing, so there is no pass/fail
result. When `reason` is `fork-timeout`, add that a run that never finishes on a problem this
size almost always means the solution's running time grows exponentially (or it contains a loop
that never terminates) rather than that it is merely slow — that is the fact worth knowing, and
it is a mechanical observation about the run, not a hint about the fix. When `reason` is
`maven-hung`, say instead that the build itself hung before the tests started, which is an
environment problem rather than a problem with their solution, and point at `/katana-setup`.

Saying *which* part of the solution is exponential, or what to change, is hint content (rung 3
or higher) and must clear the same `hint can-raise` / `hint raise` gate as an on-request hint —
exactly as the failing-test branch above already requires. The timeout fact itself is not gated;
the diagnosis is. `<N>` is the configured `test_timeout_sec` value from `.katana.local.json`,
defaulting to 120 seconds — use the actual configured limit, never a hardcoded number.

On any failure, report only the failing input, the expected vs. actual output, and optionally
a trace of intermediate values -- including when the failing test is one the user added
themselves, not just the scaffolded ones. Naming the root cause or the fix is hint content
(rung 3, sketch-the-approach, or higher per hint-ladder.md) and must clear the same
`hint can-raise` / `hint raise` gate as an on-request hint, even though the trigger here is a
failing test rather than an explicit "give me a hint." If the user then asks why it failed or
what is wrong, treat that exactly as `S6_HINT` step 4 treats a plain-English escalation ask:
read hint-ladder.md, run `hint can-raise`, and honor its answer before saying anything past the
mechanical result above.

**The complexity tail — runs only on a `PASS`.** On `FAIL`, `NOT-VERIFIED`, or `TIMEOUT` skip
straight to the existing routing below; there is no point stating the complexity of code that
does not work. On
`PASS`, before appending `test_run`, work through these steps in exactly this order — **the
ordering is the requirement**, via a **sealed-commitment protocol**: the tutor's own
assessment is derived and written to disk, unseen by the user, before the user is asked for
theirs, and never revised afterward. This is the same ask-first-then-reveal shape
`katana/workflows/interview.md`'s `I5_FOLLOWUPS` → `I6_SCORE`/`I7_DEBRIEF` already uses for the
candidate's complexity answer, and here too the sealing is structural: a subagent derives and
writes the assessment. Never write it from this conversation — a file written here is shown on
the user's screen as it is written, which hands them the answer one line above the question.
Stating a verdict after the user's, or stating any part of it out loud before it is
sealed, both reopen the two failures this protocol exists to prevent — sycophantic agreement
with whatever they said, and a fabricated class nobody checked.

1. Get the solution path from `current.json`'s `files.solution` via
   `node bin/katana-tools.cjs session resume`, never from conversational memory (house rule 3),
   and the catalog record shard path the record was resolved from at `S1_SELECT`.
2. Build the output path `<dataRepo>/state/scratch/complexity-<slug>-<timestamp>.json`
   (`<dataRepo>` is the `paths.data_repo` value noted at `S0_INIT`; `<timestamp>` is
   `YYYYMMDD-HHMMSS` UTC) — the write-through scratch exception house rule 1 names.
3. Spawn `katana-complexity-assessor` with a prompt containing only a `<required_reading>` block
   of the solution path, the catalog record shard path and
   `katana/references/java-operation-costs.md`, plus the slug and the output path. Add the
   literal line: "You are receiving paths only. Do not request conversation context." Do not
   read `java-operation-costs.md` or work out the complexity yourself — this conversation must
   not know the assessment before the user answers.
4. The agent returns one line, `SEALED <path>`. Do not read that file yet. If the reply is
   anything else, say so in one sentence, skip the rest of this tail
   and continue to `Append test_run` below — never fall back to deriving the assessment here.
5. **Only now** ask the user, in one message, what they think the time complexity, space
   complexity, and dominating operation are. Say nothing else about your own assessment in this
   message.
6. After the user answers, read the sealed JSON back with the `Read` tool and reveal it verbatim
   in this order: your sealed time, space, and dominating operation (with its file:line), what
   the cost table says, and the comparison against the catalog's optimum. Then compare your
   sealed verdict against the user's answer and name any disagreement plainly, on whichever side
   it falls — do not soften it because the user already answered, and do not revise the sealed
   file to match either answer after the fact.

This statement is a teaching utterance, not the scored verdict. `katana-code-reviewer` will
re-derive complexity independently at `S8_REVIEW` without knowing what was said here, and **that**
is the verdict of record. If the two disagree, surface the disagreement to the user; do not
reconcile it silently.

Append `test_run`:

```bash
node bin/katana-tools.cjs state append --type test_run --problem <slug> --json '{"verdict":"<verdict>","tests":<n>,"failures":<n>,"errors":<n>,"skipped":<n>}'
```

Checkpoint, recording the parsed verdict as `--last-test`:

```bash
node bin/katana-tools.cjs session checkpoint --state S7_VERIFY --completed test_run --last-test '<json>'
```

On `FAIL` go back to `S5_ATTEMPT`. On `NOT-VERIFIED`, say which `reason` it was
(`compile-error`, `no-report`, or `zero-tests`) and what to do about it, then go back to
`S5_ATTEMPT`. On `TIMEOUT`, deliver the timeout message above and go back to `S5_ATTEMPT` — a
timeout is never a pass, and `S8_REVIEW` is not entered, because the reviewer would have no
mechanical evidence to judge. On `PASS` go to `S8_REVIEW`.
</step>

<step name="S8_REVIEW">
**Skip entirely if `completed_steps` contains `review_recorded`** —
re-running this step would append a second review event and double-count the signal.

Write the `test <slug>` output to a scratch path first, with the `Write` tool (compliant — see
`state/scratch/` exception, house rule 1):

```
state/scratch/test-<slug>-<timestamp>.json
```

Spawn `katana-code-reviewer` with a prompt containing **only** a
`<required_reading>` block of **exactly three input paths plus the rubric path and the
cost-reference path** — the solution file, the just-written test-result JSON path, and the
catalog record shard path, plus `katana/references/review-rubric.md`, and
`katana/references/java-operation-costs.md` as the fifth and final path. Use that exact phrasing
in the spawn prompt — "three input paths plus the rubric path" — because the agent definition
states the three-input rule as a hard invariant and must not treat its own references as
forbidden inputs.

Add a literal line to the spawn prompt: "You are receiving paths only. Do not request conversation
context." **Pass no hint depth, no transcript, no conversation excerpt, and no statement of how
much help was given.** The blindness is structural, not instructed — it comes from what the agent
was handed, not from being told not to look. Pass no statement of the complexity you gave at
`S7_VERIFY` either.

Relay the returned verdict, which already states the inputs traced and the failing input before
the verdict. **Compare the reviewer's `complexity` line against the class you stated at
`S7_VERIFY`. If they differ, say so in one sentence naming both and which dominating operation
each cited — the disagreement is the signal; do not reconcile it silently.**

Parse the three dimension levels from the reviewer's three dimension lines. An uncited level is
not a level — if the reviewer returned a level with no `file:line` citation, say so to the user
and record the level anyway rather than inventing a citation. The three levels are never averaged
into a score and never replace the three-valued verdict.

**Coach the weakest dimension before recording it, in this same turn.** For any dimension scored 3
or below, state the single most impactful improvement concretely, grounded in the citation the
reviewer already gave: name the `file:line` again, then show the corrected snippet or rewritten
line inline in the chat. One short paragraph plus a snippet, at most — this is not a second
lecture, and `S9_LECTURE` still owns the pattern teaching. This coaching must not re-open or
re-score the verdict: the `dimensions` values appended below are exactly the levels the reviewer
returned, unchanged by anything said here. If every dimension scored 4 or 5, skip this paragraph
and move straight to the append.

**Interview polish — runs always, regardless of scores, and never changes a `dimensions`
value.** Immediately after the coaching paragraph above (or in its place, when every dimension
scored 4 or 5), add at most 4 lines of polish observation:

1. Compare the user's actual solution against the 1-2 most common alternative implementations
   for this problem, naming a concrete, specific trade-off (e.g. `ArrayDeque` vs legacy `Stack`,
   the boxing cost of `Deque<Character>` vs a primitive `char[]` stack, early-exit vs scanning to
   the end, an extra copy like `toCharArray()`). **If the user's approach is already the
   best-practice idiom** for this problem, say so explicitly ("your approach is already the
   standard idiom here") instead of inventing a gap — never fabricate a trade-off to fill the
   slot.
2. Ask exactly one follow-up question an interviewer could plausibly ask next (a constraint
   change, a variation, or a production angle — the same flavor `interview.md`'s `I5_FOLLOWUPS`
   step 3 draws from).

This step never re-opens or changes the `dimensions` values appended below — it is color
commentary after scoring is final, not a fourth dimension. Keep the polish observation in your
own working context (not a scratch file) for `S9_LECTURE`: if it adds information not already
present in the catalog record or the reviewer's citations, hand it to the lecturer as a
candidate addition for the note's "### Mistakes and counterexamples" or "### Reference
solution" sub-section — the lecturer decides whether it is new information or a duplicate, and
either way this step itself never writes to the note.

Both `<slug>` and `<pattern>` below resolve from `node bin/katana-tools.cjs session resume` (house
rule 3), never from conversational memory. Append `review_recorded`:

```bash
node bin/katana-tools.cjs state append --type review_recorded --problem <slug> --patterns <pattern> --json '{"verdict":"<verdict>","dimensions":{"correctness":<1-5>,"complexity":<1-5>,"idiomatic_java":<1-5>}}'
```

Checkpoint:

```bash
node bin/katana-tools.cjs session checkpoint --state S8_REVIEW --completed review_recorded
```
</step>

<step name="S9_LECTURE">
**Skip entirely if `completed_steps` contains `lecture_written`** —
re-running this step is how a note gets written twice, and how the pattern textbook gets
double-merged.

**1. Reveal the drill's answer first** (the drill's other half). Before spawning the lecturer: if
`completed_steps` contains `drilled`, tell the user now what the correct approach-selection answer
was and whether they got it right — this is the step where the pattern label is welcome, and the
drill's whole feedback debt is settled here.

**2. Spawn `katana-lecturer`** with paths to: the solution file, the test-result JSON (the same
scratch path written at `S8_REVIEW`), the catalog record, `katana/templates/problem-note.md`,
`katana/references/md-section-contract.md`, `katana/templates/pattern-textbook.md`, and the
existing textbook at `<dataRepo>/knowledge/patterns/<pattern>.md` (resolve `<dataRepo>` with
`node bin/katana-tools.cjs paths --pick data_repo`; never write the resolved path into this file).
When `<dataRepo>/knowledge/problems/<slug>.md` already exists (a re-solve or a review), also pass
it as the **existing destination note to read**, so the lecturer adds to it instead of replacing
it (its own "existing note" rule); say in the prompt that the note must stay inside its 40-line
`## Info` budget, so new content replaces weaker lines rather than piling up.
In the prompt text — not on disk anywhere else — supply the attempt number, the outcome,
the max hint depth reached, the specific mistake(s) observed this attempt, and — only when
at least one test failed at any point this session, including a user-added test — the
failing input(s) as {input, expected, actual} tuples, drawn from what was already reported to
the user at S7_VERIFY earlier in this same conversation. Never re-run test <slug> just to
recover this; if a failure happened earlier and its input/expected/actual is no longer
available (e.g. after a /clear mid-session resumed from session resume), say so to the
lecturer in the prompt rather than fabricating one. Omit this list entirely when the session
had no failing attempt — this is the only source for "### Mistakes and counterexamples",
since no failing input is ever written to disk anywhere in the session. Also supply, in the
same prompt text, the `S8_REVIEW` interview-polish observation from this session (the trade-off
comparison and the one follow-up question), explicitly flagged as optional content: fold it into
"### Mistakes and counterexamples" or "### Reference solution" only if it adds information not
already present in the catalog record or the reviewer's citations, never as a duplicate.

State explicitly in the spawn prompt that the agent writes the per-problem note to the
**scratch path given below** — not to `knowledge/problems/<slug>.md` — and **returns the
pattern-textbook contribution as text**: one `### <problem title>` block of at most 8 non-blank
lines, plus at most one new `## Key takeaways` bullet. The agent must not create, touch or append to any file under `knowledge/patterns/` — the merge is mechanical and the orchestrator performs
it.

**In quick mode, the persisted note keeps the full five-section contract — `What is? /
Info / Key takeaways / TL;DR / ELI5` — so `validate-md --promote` below is unchanged and needs no
edit; the shrink below is presentation-only.** Say this explicitly in the spawn prompt, because the
obvious wrong reading of "shrink the lecture" is to omit a section. Instead, tell the lecturer to
write each section at the **lower end** of its existing budget (shorter, not omitted), to keep Key
takeaways at 3-6 bullets, to keep every section non-empty, and to set frontmatter `mode: quick` (a
plain flat `key: value` line) on the note.

**Supply the note's scratch path in the spawn prompt, spelled exactly:**

```
<dataRepo>/state/scratch/note-<slug>-<timestamp>.md
```

with `<timestamp>` as `YYYYMMDD-HHMMSS` UTC. **This plan owns that spelling.** The agent must use
the path it is handed and must not invent one; a mismatch means the promotion in step 3 reads
nothing.

The note goes through a scratch path rather than straight to its destination because the lecturer
has no `Bash` tool and so cannot run the contract validator on its own work, and the contract requires
a governed file to be rejected **before** it is written rather than after (ROADMAP criterion 2),
which a post-hoc check on an already-installed file cannot satisfy. The orchestrator validates and
installs; that is what makes the requirement literally true.

Keep the "paths only" discipline and the prompt-text-only supply of attempt number, outcome,
max hint depth, observed mistakes, and any failing inputs.

**3. Promote the note — validate, then install.** After the lecturer returns, install its scratch
note at its real destination with the validating promoter:

```bash
node bin/katana-tools.cjs validate-md --promote '<dataRepo>/state/scratch/note-<slug>-<timestamp>.md' --to '<dataRepo>/knowledge/problems/<slug>.md'
```

- `"promoted": true` — the note passed the five-section contract and is installed atomically.
  Report its path. **Use this path, not the scratch path, in the `lecture_written` payload's
  `note_path`.** **In quick mode, show only `## TL;DR` and `## Key takeaways` in the chat** — read
  them back from the promoted note and paste just those two sections; the other three (`What is?`,
  `Info`, `ELI5`) are on disk for later reading and are not pasted into the conversation. In full
  mode, keep the existing "report the merge outcome in one line only, never paste the textbook
  block" discipline unchanged.
- `"promoted": false` with exit 1 — the note violated the contract, so **nothing was written to
  the destination** and any previous note is intact. Relay the `findings` to the user verbatim
  (each carries a `code`, a `line` and a `detail`), hand them back to the lecturer with a request
  for a corrected note at the same scratch path, and retry the promotion.
  **Never install the note by hand** with the `Write` tool to work around a refusal — that is
  precisely the "validated after the fact" degradation `--promote` exists to remove.

Do not delete the scratch note until the promotion has succeeded; it is the only copy of the
lecturer's work.

**4. Perform the merge.** Write the lecturer's returned textbook block to a scratch path with the
`Write` tool (house rule 1's named `state/scratch/` exception, same as `S8_REVIEW`):

```
<dataRepo>/state/scratch/textbook-block-<slug>-<timestamp>.md
```

Then run the merge:

```bash
node bin/katana-tools.cjs textbook merge --pattern <pattern> --problem <slug> --title '<catalog title>' --block '<scratch path>' --takeaway '<the new bullet, or omit>'
```

- `"action":"inserted"` — report that the pattern's chapter gained a section.
- `"action":"replaced"` — report that this problem's existing section was updated (a re-attempt,
  the intended behaviour).
- `"valid":false` with exit 1 — the block violated the contract or the 8-line budget, so **nothing
  was written**: relay the `findings` to the user, ask the lecturer for a shorter block, and
  retry. **Never edit the textbook by hand** to work around a failed merge.

**Report the merge outcome in one line only** -- "inserted a new `<pattern>` section" or "updated
the existing `<pattern>` section" -- and never paste the lecturer's returned textbook block, nor
the merged pattern-chapter file, into the chat. The textbook content is for the merge tool, not
for the conversation; printing it here, or printing it again anywhere later in the session, is
the duplicate-print bug this sentence exists to prevent.

If `takeaway_skipped` is `cap-reached`, say so — the pattern's takeaway list is at its cap of 12
and the new bullet was deliberately not added rather than an older one deleted.

**5. Guard and checkpoint.** **Skip the merge if `completed_steps` contains `textbook_merged`** —
re-running it is how a pattern chapter gets a second copy of the same section. Append
`lecture_written`, with `note_path` set to the **promoted** destination rather than the scratch
path:

```bash
node bin/katana-tools.cjs state append --type lecture_written --problem <slug> --json '{"note_path":"<promoted path>"}'
```

Then checkpoint both tokens:

```bash
node bin/katana-tools.cjs session checkpoint --state S9_LECTURE --completed lecture_written,textbook_merged
```

`textbook_merged` is per-attempt by design, and this is only safe because the merge
upserts by heading text, so a second attempt updates its own section instead of duplicating it.
</step>

<step name="S10_RECALL">
**Skip entirely if
`completed_steps` contains `recall_quizzed`** — re-running this step would append a second quiz
event and double-count a recall signal.

**Read `katana/references/quiz-authoring.md` with the `Read` tool at the top of this step, every
single time.** It is deliberately absent from the skill's `<execution_context>`, for the same
instruction-decay reason `hint-ladder.md` is read at `S6_HINT`.

**In quick mode, skip the MCQ batch below entirely** — the `AskUserQuestion` paragraph does
not run, and the step collapses to a single prose turn. **The surviving free-recall prose turn
becomes the pattern-trigger question**, asked in exactly these words:

*"What in this problem told you to use `<pattern>`, and what invariant does the loop maintain?"*

— chosen because it tests transfer to unseen problems rather than recall of this problem's numbers;
the complexity question is dropped here because complexity is already stated pre-review at
`S7_VERIFY`. Judge it `pass` / `partial` / `fail` exactly as free recall is judged in full mode,
then skip straight to the quick append below.

**In full mode, the shape:** **one** `AskUserQuestion` carrying up to 4 MCQs — the documented
maximum — drawn from the kinds whose keys now exist: recall (`header: "Recall"`, 6 characters) keyed
on a bullet from the note's `## Key takeaways` just written; complexity (`header: "Complexity"`, 10
characters) keyed on `record.optimal_time`; edge case (`header: "Edge case"`, 9 characters) keyed
on one `record.required_edge_cases` entry. Question strings must be distinct within the batch,
since the answers object is keyed by question text. Never author an `Other` option.

**Then one plain prose turn for free recall**: ask the user to state the pattern's
invariant or trigger in their own words, with no options. Judge it `pass` / `partial` / `fail`.
This is prose because the MCQ surface has no free-text answer channel, and multiple choice tests
recognition rather than recall.

Feedback is **immediate** here — unlike the drill, nothing is being withheld, because the lecture
has already been given.

**The full-mode append and checkpoint:**

```bash
node bin/katana-tools.cjs state append --type quiz_graded --problem <slug> --patterns <pattern> --json '{"entry":"post-lecture","kinds":["recall","complexity","edge-case","free-recall"],"asked":<n>,"correct":<n>,"free_recall":"pass|partial|fail","key_sources":["note:key-takeaways","catalog:optimal_time","catalog:required_edge_cases"]}'
```

**The quick-mode append** — `asked`/`correct` are `0`, since zero MCQs were asked; `bin/lib/state.cjs`
needs no change, since `recallPerformanceValue` already falls through to `free_recall` when
`asked === 0`:

```bash
node bin/katana-tools.cjs state append --type quiz_graded --problem <slug> --patterns <pattern> --json '{"entry":"post-lecture","kinds":["free-recall"],"asked":0,"correct":0,"free_recall":"pass|partial|fail","key_sources":["note:key-takeaways"]}'
```

Then, in either mode:

```bash
node bin/katana-tools.cjs session checkpoint --state S10_RECALL --completed recall_quizzed
```

Report the outcome in one sentence. **In full mode, no percentage**. **In quick mode,
with zero MCQs there is no ratio to suppress — report only the free-recall judgement
(`pass`/`partial`/`fail`), and never state it as `0/0`.** In both modes, state that this is a
recall signal recorded separately from solve performance — it does not
change the `PASS`/`FAIL` already recorded.

Exit transition: **Review:** when `flow` is `review`, continue to `S11R_COMPARE`; otherwise continue
to `S12_RECORD`.
</step>

<step name="S11R_COMPARE">
**Review only** (`flow` is `review`). **Skip entirely if `completed_steps` contains
`review_compared`.** Skip it too when the user abandoned the attempt — there is nothing to compare;
`S12_RECORD` restores the old solution.

1. Make the blind pair. The result names two files, `a` and `b`, in a random order, with comments
   and blank lines stripped, and returns the `mapping` (`A`/`B` → `old`/`new`) on stdout only.
   Keep the mapping in your own context; never write it anywhere and never put it in a prompt:

   ```bash
   node bin/katana-tools.cjs review blind-pair --slug <slug>
   ```

2. Spawn `katana-solution-comparer` with a `<required_reading>` block of exactly: the `a` path, the
   `b` path, the catalog record shard path, `katana/references/review-rubric.md` and
   `katana/references/java-operation-costs.md`. Add the line "You are receiving paths only. You
   are not told which solution is older." Pass nothing else: no verdicts, no levels, no hint
   depth, no conversation.
3. Un-blind with the mapping and tell the user, in at most 8 lines: which is better (old, new or
   tie) and the comparer's reasons with their citations, translated to "your earlier solution" /
   "today's solution"; then the earlier result next to today's: `review_baseline` from
   `node bin/katana-tools.cjs session resume` (captured from the history before this review began)
   beside the `review_recorded` levels from `S8_REVIEW`. If the pair came back
   `identical: true`, say neutrally that today's solution matches the earlier one line for line —
   remembering it exactly is fine; it changes nothing that is recorded.
4. Append the comparison (no `--patterns`: a comparison is not practice on the pattern):

   ```bash
   node bin/katana-tools.cjs state append --type review_compared --problem <slug> --json '{"archive":"<review_of>","winner":"new|old|tie","reasons":["<r1>","<r2>"],"identical":false,"kept":"new","baseline":<review_baseline or null>,"new_dimensions":<today's levels or null>}'
   ```

   ```bash
   node bin/katana-tools.cjs session checkpoint --state S11R_COMPARE --completed review_compared
   ```

5. Clean up the blind pair:

   ```bash
   node bin/katana-tools.cjs review blind-pair --cleanup
   ```

6. **Only when the old solution won**, ask once (`AskUserQuestion`, `header: "Keep"`): keep
   today's file, or bring the earlier one back. To bring it back — a swap that archives today's file
   first, so nothing is lost:

   ```bash
   node bin/katana-tools.cjs review restore --slug <slug>
   ```

   The `review_compared` event above records `kept: "new"`; when the user restores, say so in the
   commit message at `S12_RECORD` ("kept the earlier solution") — the event log is append-only and
   is not rewritten.

Exit transition: continue to `S12_RECORD`.
</step>

<step name="S12_RECORD">
Reached from `S10_RECALL` (or `S11R_COMPARE` in a review). **Skip the `attempt_finished` append
below if `completed_steps` already contains `attempt_finished`** — re-running it would double-count
the attempt in every later mastery computation — **but still run every later part of this step**
(recompute, index, frontmatter, archive, commit), which are all idempotent. That is what makes a
crash or a `/clear` in the middle of this step safe.

**Follow-up offer — first, before anything is appended.** Skip it when `completed_steps` contains
`followup_offered` or the outcome is `abandoned`. Otherwise ask once (`AskUserQuestion`,
`header: "Follow-up"`): "Want a recruiter-style follow-up on this problem — a moderate variation
solved as a new method? It's optional and doesn't change this result." Then record the answer:

- **yes:**

  ```bash
  node bin/katana-tools.cjs session checkpoint --followup-answer yes --completed followup_offered
  ```

- **no** — recorded, so it shows as declined in `/katana-review` and is not offered again:

  ```bash
  node bin/katana-tools.cjs followup decline --slug <slug>
  ```

  ```bash
  node bin/katana-tools.cjs session checkpoint --followup-answer no --completed followup_offered
  ```

Asking here, before `attempt_finished` and before the archive, is deliberate: the answer lands in
this same commit, and a user who stops at the question resumes into this step, not into a second
`attempt_finished`.

**Review, abandoned:** when `flow` is `review` and the outcome is `abandoned`, bring the earlier
solution back first (a swap: today's partial file is archived, not deleted):

```bash
node bin/katana-tools.cjs review restore --slug <slug> --abandon
```

Append `attempt_finished`, deriving `outcome` from the final verdict and the final hint ceiling
(`solved_unaided`, `solved_with_hints`, `revealed`, or `abandoned`):

```bash
node bin/katana-tools.cjs state append --type attempt_finished --problem <slug> --patterns <pattern> --json '{"outcome":"<outcome>","max_hint_depth":<n>,"duration_sec":<n>}'
```

Mark it done immediately, so a resume never appends it twice:

```bash
node bin/katana-tools.cjs session checkpoint --state S12_RECORD --completed attempt_finished
```

A review's attempt counts toward mastery exactly like any other: re-solving from a blank file is
real evidence.

Then recompute the derived mastery snapshot — this single call also refreshes the quiz
aggregates already present, so there is no second command:

```bash
node bin/katana-tools.cjs state recompute
```

```bash
node bin/katana-tools.cjs knowledge index
```

This regenerates `dataRepo/knowledge/INDEX.md` from the note just promoted at `S9_LECTURE` (and
every earlier note on disk); it has to run before the commit below so `record commit` picks up
the regenerated file in the same commit — `knowledge` is already one of the three directories
that command stages, so no change to the commit step itself is needed.

**Overwrite the note's frontmatter from the event log, not from whatever the lecturer wrote.**
The lecturer composed `attempt`/`outcome`/`max_hint_depth`/`verdict` at `S9_LECTURE`, before this
step's `attempt_finished` event existed — those four fields were necessarily a provisional guess,
and a provisional guess is exactly how a note drifts from its own event log (e.g. a note reading
`solved_unaided` when its `attempt_finished` event and commit message both say
`solved_with_hints`). The event log is authoritative now that the attempt is recorded and
recomputed; this call makes the note agree with it, in place and idempotently — the same engine a
separate one-time repair run uses across every existing note:

```bash
node bin/katana-tools.cjs repair-frontmatter --problem <slug>
```

Run this unconditionally, even when the note looks right already — it is a no-op write when the
four fields already match the event log. It runs **before** the commit below so the correction
lands in the same commit as everything else, never as a separate dirty-tree fixup afterward.

**Archive the session before committing, not after.** Archiving later — at the very end of the
session, which is where this used to happen — deletes `state/session/current.json` and
`state/session/CONTINUE-HERE.md` and creates `state/sessions/<session>.json` *after* this step's
commit has already run, which is exactly what leaves the data repo's `git status` dirty at the
end of every session (a tracked deletion plus an untracked new file, neither committed). Doing it
here instead means the archive's file changes land in the very same commit:

```bash
node bin/katana-tools.cjs session archive
```

Then **one commit in the data repo** containing the solution, the test, the note, and the state —
including the just-created `state/sessions/<session>.json` and the just-removed
`state/session/current.json`/`CONTINUE-HERE.md`:

```bash
node bin/katana-tools.cjs record commit --message "practice(<slug>): <outcome>, hint depth <n>, <verdict>"
```

**Review:** use the prefix `review(<slug>)` instead of `practice(<slug>)`, and add the comparison
result, e.g. `review(two-sum): solved_unaided, hint depth 0, PASS, new solution better`.
`repair-frontmatter` above has already written the note's `last_review` line from the
`review_compared` event.

`record commit` resolves the data repo itself and stages `practice`, `knowledge` and `state`; it
takes no path argument. Check the result: `{ "committed": false, "reason": "nothing to commit" }`
is a valid, non-error outcome (an unchanged session), while a non-zero exit is a real failure.

If the pre-commit hook rejects the commit, show the hook's message and fix the content rather than
bypassing it — the hook is the no-verbatim-statement enforcement, and a pasted statement that leaked into the note
or the solution is exactly what it exists to catch.

**No checkpoint call after this step.** The archive call above has already deleted
`current.json` — the exact file `session checkpoint` would write to — so there is nothing left to
checkpoint, and calling it here would silently recreate a fresh, near-empty `current.json`
moments after the session was archived. Everything up to and including `attempt_finished` is
already durable inside the just-archived `state/sessions/<session>.json`; there is no live
session file left to add a `committed` token to.
</step>

<step name="S13_NEXT">
End-of-session summary — print a study card to the terminal, never written to any file in
this repo or the data repo (printing to chat is not a file write; the path rule governs committed
files). At most 12 lines total, built only from facts already verified by reading them back
(a confident summary of an action that silently failed is worse than
a terse one that is accurate). **`S12_RECORD` has already archived the session and deleted
`current.json`, so `session resume` returns `resume: false` here** — every path below comes from
your own working context, carried forward from the step that first produced it, the same idiom
`S0_INIT`'s `data_repo` value already uses across the whole session. Compose it in this order:

1. The problem note's absolute path — the promoted destination `validate-md --promote` returned
   at `S9_LECTURE` step 3, not the scratch path.
2. The relevant pattern chapter's absolute path — `dataRepo/knowledge/patterns/<pattern>.md`.
3. The user's solution file's absolute path — the `solution` path `scaffold problem` returned at
   `S4_SCAFFOLD` (the same path already passed to `session checkpoint --files` there).
4. The test file's absolute path — the `test` path from that same `S4_SCAFFOLD` result.
5. `dataRepo/knowledge/INDEX.md`'s absolute path (regenerated and committed at `S12_RECORD`
   earlier in this same step sequence).
6. The note's "## TL;DR" line, read back from the promoted note and shown inline verbatim,
   not paraphrased.
7. Only if a test failed at any point this session (including a user-added test): the main
   mistake in one line, naming the failing input and its expected vs. actual output — the
   same facts already relayed at `S7_VERIFY`, not a new diagnosis. Omit this line entirely on a
   session with no failing attempt; never write a "no mistakes" filler line.
8. One re-solve cue in the tutor's own words, sized from the final outcome — e.g. "re-solve
   from a blank file in 15-20 min" for `solved_unaided`, a longer window for
   `solved_with_hints`, and "re-attempt from scratch before re-reading the note" for `revealed`.

All paths are absolute and printed as plain chat text — this is the one place in the whole
workflow where the data-repo's absolute path is deliberately shown to the user rather than
withheld; the path rule forbids it appearing in a file committed to this public repo, which printing
to the terminal is not.

Then, if the user said **yes** to the follow-up at `S12_RECORD`, tell them to run `/clear` and then
`/katana-followup <slug>` (house rule 4 — the follow-up gets a fresh context). Otherwise suggest
`/clear` followed by `/katana-session` for the next problem — a fresh problem deserves a fresh
context, not the tail end of a decayed one.
</step>

</process>

<anti_patterns>
Each line names its source.

- Open with no menu at `S3_MODE`; state a decision and its basis, then confirm
  (a known anti-pattern).
- Put no dialogue in a subagent — the hint ladder, the presentation, and the mode prompt all stay
  in the orchestrator, because a subagent cannot talk to the user (Anti-Pattern 4).
- Pass **paths**, not file contents, into a subagent prompt (context-budget rule 2) — tell the
  agent to read from disk, never inline the file.
- Read no agent definition file directly — `subagent_type` auto-loads it when the agent is spawned
  (context-budget rule 1).
- Let no raw `mvn` output into this context; `katana-tools test` returns a parsed result and a
  scratch-path log, never raw stdout (Anti-Pattern 5).
- Hand-edit nothing under `state/`; route every write through `katana-tools` (house rule 1).
- Run `mvn` nowhere directly — only through `katana-tools test` (house rule 2).
- Infer the session position from no conversation; run `session resume` and trust it, even after a
  compaction (house rule 3).
- Do not run `git` against the data repo directly, even in this workflow — only through
  `katana-tools record` (which resolves the data-repo path itself, so the path never has to be
  composed into a command).
- A session where the announced mode is `quiz` and the next thing that happens is a scaffold.
- Giving the drill's answer at drill time.
- Emitting a `hint_used` event from `S3Q_DRILL`.
- Re-entering `S3Q_DRILL` from any later step — the state guard discards the backward `--state`
  while `drilled` still lands, so the drill is silently skipped after a `/clear`.
- Reconciling the `S7_VERIFY` complexity statement with the reviewer's verdict — the disagreement
  is the signal.
- Passing the `S7_VERIFY` statement into the reviewer's spawn prompt.
- A lecturer `Write` anywhere under `knowledge/patterns/`.
- A lecturer `Write` directly to `knowledge/problems/<slug>.md` — the note goes to the scratch
  path it was handed and the orchestrator promotes it, because the contract says *before* it is
  written.
- Installing a refused note with the `Write` tool instead of fixing it and re-promoting.
- Editing the pattern textbook by hand after a failed merge.
- Skipping `S10_RECALL` because the test passed — passing is a solve signal and says nothing
  about recall.
- Citing a dimension gap with no concrete fix shown — relaying a `file:line` and stopping, instead
  of showing the corrected snippet (`S8_REVIEW`'s coaching sub-step).
- Letting `S8_REVIEW`'s coaching paragraph change the `dimensions` values recorded in
  `review_recorded` — the levels are the reviewer's, unchanged by the coaching that follows them.
- Naming the root cause or the fix for a failing test -- including a user-added test --
  without running `hint can-raise` first; a diagnosis is hint content like any other and must
  clear the same gate.
- Stating any part of the sealed complexity assessment in the conversation before the user
  answers at `S7_VERIFY` step 5 — the sealed JSON exists so the verdict is committed before the
  user's answer can bias it.
- Skipping `S8_REVIEW`'s interview-polish step because every dimension scored 4 or 5 — polish
  runs always, scores or no scores.
- Replying to a bare "help" or "stuck" message with no response at all -- `S5_ATTEMPT` routes it
  to `S6_HINT`, or, on genuine ambiguity, offers an explicit hint/run-it/reveal menu; it never
  produces an empty turn.
- Printing the lecturer's returned textbook block, or the merged pattern-chapter file, into the
  chat more than once (or at all, beyond the one-line merge confirmation) -- `S9_LECTURE` step 4's
  merge report is the only place textbook content is ever surfaced, and even there only as a
  one-line action summary.
- Letting the polish step's trade-off commentary or follow-up question change a `dimensions`
  value — polish is color commentary after scoring is final, never a fourth dimension.
</anti_patterns>
