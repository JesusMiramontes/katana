<purpose>
Run the `/katana-quiz <pattern>` prove-recall entry point (D-02, `QUIZ-01`): prove recall on a
pattern with a short mixed quiz plus one free-recall question, scored and logged as a recall
signal separate from solve performance, without starting, continuing, or clobbering a problem
session.
</purpose>

<core_principle>
This workflow appends events and nothing else. It never writes `current.json` — it never runs
`session checkpoint` and never runs `session archive`.

**The canonical invocation shape, fixed by plan 01-01 and mandatory in every bash block in this
file:**

```bash
node bin/katana-tools.cjs <noun> <verb> [flags]
```

Bare `node`, repo-relative path, one command per Bash call, **no assignment and no `$( )` command
substitution**. `permissions.allow` holds command-PREFIX patterns, so wrapping the canonical
invocation in a variable assignment plus command substitution matches nothing and re-prompts on
every turn (DUR-05). Read the JSON from the tool result directly. **When the result begins with
`@file:`, make a second, separate Bash call**:

```bash
node bin/katana-tools.cjs read-file /path/returned/after/the/@file:/prefix
```

This rule is stated once here and followed at every step below without restatement.
</core_principle>

<required_reading>
@${CLAUDE_PROJECT_DIR}/katana/references/context-budget.md
</required_reading>

<process>

<step name="Q0_ORIENT" priority="first">
Resolve `$ARGUMENTS`. It is a pattern slug, a problem slug, or empty.

If an argument is present, validate it against the taxonomy:

```bash
node bin/katana-tools.cjs catalog patterns
```

If it does not match a known pattern slug, say what the legal values are and stop.

With no argument, find patterns that have logged events:

```bash
node bin/katana-tools.cjs state read --patterns
```

Ask the user which pattern with one `AskUserQuestion`, `header: "Pattern"` (7 characters), 2 to 4
options drawn from the patterns that have events.
</step>

<step name="Q1_GUARD">
Check for an in-progress problem session, **read-only**:

```bash
node bin/katana-tools.cjs session resume
```

If a problem session is in flight, say so in one sentence naming the problem and its state — "you
have `two-sum` in progress at `S5_ATTEMPT`; this quiz will not touch it" — and continue.

> This workflow appends events and nothing else. It never runs `session checkpoint` and never runs
> `session archive`. Those two commands write `current.json`, which belongs to the in-progress
> problem; writing it from here loses that problem's state, and house rule 3 would then faithfully
> resume the wrong thing. `state append` already reuses the in-flight session's id when one exists
> and mints its own when none does, so the quiz events attribute correctly with no checkpoint.
</step>

<step name="Q2_SOURCE">
Gather answer keys for the resolved pattern.

```bash
node bin/katana-tools.cjs catalog query --ref <pattern>
```

Resolve the data repo path:

```bash
node bin/katana-tools.cjs paths --pick data_repo
```

Read the pattern textbook at `<dataRepo>/knowledge/patterns/<pattern>.md` with the `Read` tool for
its `## Key takeaways` bullets — these are recall keys for a pattern the user has already been
lectured on.

A stub textbook whose takeaway is still the generated placeholder is **not** a usable key source:
in that case fall back to catalog fields only.
</step>

<step name="Q3_ASK">
**Read `katana/references/quiz-authoring.md` with the `Read` tool at the top of this step,
every single time.** It is deliberately absent from the skill's `<execution_context>`, for the same
instruction-decay reason `hint-ladder.md` is read at `S6_HINT` (and so a future entry point cannot
inherit it by reflex).

Then follow the spec: one batched `AskUserQuestion` of up to 4 MCQs mixing the kinds available for
this pattern, then one plain prose free-recall turn. Give immediate feedback — this entry point is
`prove-recall`, not the pre-code drill, so nothing is withheld.
</step>

<step name="Q4_RECORD">
Append the event, with `--patterns <pattern>` and no `--problem` (this quiz is pattern-wide):

```bash
node bin/katana-tools.cjs state append --type quiz_graded --patterns <pattern> --json '{"entry":"prove-recall","kinds":[...],"asked":<n>,"correct":<n>,"free_recall":"pass|partial|fail","key_sources":[...]}'
```

Recompute the aggregates:

```bash
node bin/katana-tools.cjs state recompute
```

Report the result to the user in one sentence with no percentage (`MAST-05` forbids percentages
in anything the user sees). End the workflow — do **not** offer to start a problem (house rule 4:
one problem per session invocation, and this entry point is not a problem session).
</step>

</process>

<anti_patterns>
- Calling `session checkpoint` or `session archive` from this workflow — it would overwrite the
  state of an unrelated in-progress problem.
- Continuing into a problem after `Q4_RECORD` — this entry point is not a problem session.
- Authoring an `Other` option on any `AskUserQuestion` call — the UI adds it automatically.
- Asking a question whose key cannot be traced to a named catalog field or note section.
- Showing the user a percentage anywhere in the report.
</anti_patterns>
