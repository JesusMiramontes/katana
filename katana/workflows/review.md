<purpose>
Run the `/katana-review` entry point: show the problems the user has already solved (when, how it
went, topic), let them sort, filter or ask for a suggestion, then re-solve the chosen one from a
fresh file through the normal `/katana-session` teaching loop, ending with a blind comparison of
the new solution against the old one.
</purpose>

<core_principle>
Review mode reinvents nothing. This file only picks the problem and opens the run; everything
after the pick is `katana/workflows/session.md`, which reads `flow: review` from disk and applies
its few review-only deltas (no drill, `review prepare` at `S4_SCAFFOLD`, `S11R_COMPARE` before
`S12_RECORD`). The flow lives in `current.json`, never in this conversation, so a `/clear`
resumes the review exactly where it stopped.

**The canonical invocation shape, fixed early and mandatory in every bash block in this
file:**

```bash
node bin/katana-tools.cjs <noun> <verb> [flags]
```

Bare `node`, repo-relative path, one command per Bash call, **no assignment and no `$( )` command
substitution**. Read the JSON from the tool result directly. **When the result begins with
`@file:`, make a second, separate Bash call**:

```bash
node bin/katana-tools.cjs read-file /path/returned/after/the/@file:/prefix
```

**Leak guard.** Before the user's new attempt is verified, never read the problem note, the
pattern textbook, or anything under `practice/archive/`, and never quote the old solution. The
old file is put aside so the user re-solves from memory; reading it back would defeat that.
</core_principle>

<process>

<step name="R0_GUARD" priority="first">
```bash
node bin/katana-tools.cjs session resume
```

- `resume: true` and `flow: review` → a review is in progress. Say the `announce` sentence and
  execute `katana/workflows/session.md` from `S0_INIT` (its resume path takes it to the recorded
  state). Do not list problems again.
- `resume: true` with any other `flow` → say which run is in progress and which command resumes it
  (`/katana-session` or `/katana-followup`), and stop. Never start a second run on top of it.
- `resume: false` → continue to `R1_LIST`.
</step>

<step name="R1_LIST">
Read the history, sorted the way the user asked (`$ARGUMENTS` may name `age`, `grade` or
`topic`, or a pattern; default `age`):

```bash
node bin/katana-tools.cjs review list --sort age
```

```bash
node bin/katana-tools.cjs review list --sort grade --pattern <pattern>
```

Render a compact table, one row per problem: title, pattern, "solved N days ago", the `grade`
words exactly as returned, times solved, last review (if any) and follow-up status. **Never show a
number as a score or a percentage**; `grade` is already words. If `count` is 0, say there is
nothing solved yet and suggest `/katana-session`. If `skipped_legacy` is above 0, mention once
that some very old events could not be attributed to a problem.

Then accept any of: a pick (title, slug or row number), a re-sort ("by topic"), a pattern filter,
or "suggest one". For a suggestion:

```bash
node bin/katana-tools.cjs review suggest
```

Relay the suggestion with its `reason` and the two `runners_up`, and let the user accept or pick.
</step>

<step name="R2_OPEN">
Open the review run. This writes `current.json` with `flow: review` and appends
`session_started` in one step:

```bash
node bin/katana-tools.cjs review start --slug <slug>
```

Tell the user in one line: "Your earlier solution will be put aside when the files are prepared;
you'll solve it again from a fresh file, then I'll compare both blind."

Then execute `katana/workflows/session.md` **starting at `S1_SELECT`** with `<slug>` as its
argument (the run is already open, so `S0_INIT`'s `session_started` append must not run again).
From here on, every step is the normal session's; the review-only behaviour is driven by
`flow: review` on disk.
</step>

</process>

<anti_patterns>
- Starting `session.md` at `S0_INIT` after `review start` (it would append a second start).
- Reading the old solution, the note or the textbook before `S7_VERIFY`.
- Showing a numeric score or a percentage in the list.
- Calling `scaffold problem` yourself — `session.md`'s `S4_SCAFFOLD` calls `review prepare` for a
  review, which puts the old file aside first.
</anti_patterns>
