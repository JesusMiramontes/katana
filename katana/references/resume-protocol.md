# Resume Protocol

`DUR-01`/`DUR-02`/`DUR-03` and the compaction rule (`DUR-04`), as a per-state checkpoint table and
an idempotence table — the specific defence against a compaction causing a silent replay of a
side-effecting step.

## What is?

The resume protocol is how a session survives a crash, a `/clear`, or a compaction: every state
transition is checkpointed to disk immediately, every entry point resumes unprompted, and
`completed_steps` guards every side-effecting step against being repeated.

## Info

### The checkpoint table

One row per S-state, naming the event appended and the `completed_steps` token added after it.
Enums quoted from `bin/lib/session.cjs`.

| state | event appended | completed_steps token added |
|---|---|---|
| `S0_INIT` | `session_started` (only when `resume` was false) | `session_started` |
| `S1_SELECT` | `problem_selected` | `problem_selected` |
| `S2_PRESENT` | (none) | `presented` |
| `S3_MODE` | `mode_selected` or `mode_overridden` | `mode_selected` |
| `S4_SCAFFOLD` | `scaffolded` | `scaffolded` |
| `S4T_TEACH` | `hint_used` (a rung-3 jump, mode `teach` only) | `taught` |
| `S6_HINT` | `hint_used` | (none — the rung lives in `hint_ceiling`) |
| `S7_VERIFY` | `test_run` | `test_run` |
| `S8_REVIEW` | `review_recorded` | `review_recorded` |
| `S9_LECTURE` | `lecture_written` | `lecture_written` |
| `S12_RECORD` | `attempt_finished` | `attempt_finished`, then `committed` |

### The idempotence table

The entry condition for each side-effecting state — the specific defence against a compaction
causing a silent replay:

| state | skip when completed_steps contains | why re-running is harmful |
|---|---|---|
| `S4_SCAFFOLD` | `scaffolded` | would overwrite the user's in-progress solution |
| `S4T_TEACH` | `taught` | would re-teach and silently re-raise an already-granted ceiling |
| `S8_REVIEW` | `review_recorded` | would append a second review event and double-count the signal |
| `S9_LECTURE` | `lecture_written` | would write the note twice; in Phase 2 it would double-merge the pattern textbook, which is how accumulated understanding gets destroyed |
| `S12_RECORD` | `attempt_finished` | would double-count the attempt in every later mastery computation |

### The three operating rules

1. **Resume is the first step of every invocation and it is unprompted** (D-28). Run
   `node bin/katana-tools.cjs session resume`, and when it returns `resume: true` say the
   returned `announce` sentence and continue from the reported state. The tutor does not ask
   whether to resume.

   `S0_INIT` has a row at all because `session_started` is appended before any checkpoint exists,
   so a crash in that window leaves no `current.json`, the next invocation reports
   `resume: false`, and a second `session_started` goes into a log whose entire value is
   replayability. Checkpointing immediately after the append closes the window. The step is not
   side-effecting beyond the append, so the cost of getting this wrong is duplicate lifecycle
   events rather than lost work — but it is still a one-line fix worth naming here.

2. **Checkpoint after every transition**, with
   `node bin/katana-tools.cjs session checkpoint --state <S> --problem <slug> --completed <token>`.
   The `--completed` value is a union, so passing only the newly completed token is correct.

3. **When you are unsure where the session stands, run `session resume` and trust it** — do not
   infer from the conversation. This is CLAUDE.md house rule 3, stated here in the same words.
   Compaction destroys conversational memory but not disk.

## Key takeaways

- `S0_INIT`'s row exists purely to close the window between appending `session_started` and the
  first checkpoint — a one-line fix, not a load-bearing mechanism.
- `completed_steps` is a union set: checkpointing never drops an earlier token, so a resumed
  session cannot lose its place.
- `S4_SCAFFOLD`, `S8_REVIEW`, `S9_LECTURE`, and `S12_RECORD` are exactly the four states a
  compacted or crashed session must never silently re-run.
- Session state is never persisted via a `SessionEnd` hook (`DUR-04`): those hooks share a 1.5
  second total budget across all hooks, cannot block, and have their output discarded — silent
  data loss by design. Every write happens at an explicit transition inside the workflow instead.
- Resume is a read-only operation — it reports and continues, it never deletes anything. Only
  `session archive` deletes `current.json` and `CONTINUE-HERE.md`, at clean session end.

## TL;DR

Checkpoint to disk after every state transition with the matching `completed_steps` token, call
`session resume` unprompted at the start of every invocation and trust its answer over the
conversation, and never let a resumed session re-run `S4_SCAFFOLD`, `S8_REVIEW`, `S9_LECTURE`, or
`S12_RECORD`.

## ELI5

It's a save-game file that gets updated after every level, not just at the end — so if the game
crashes, you reload at the last level you actually finished, and the game doesn't make you replay
a boss fight you already won.
