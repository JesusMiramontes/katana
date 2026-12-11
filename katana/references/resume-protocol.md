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
| `S0_INIT` | `session_started` (only when `resume` was false), `session_resumed` (only when `resume` was true) | `session_started` (new sessions only) |
| `S1_SELECT` | `problem_selected` | `problem_selected` |
| `S2_PRESENT` | (none) | `presented` |
| `S3_MODE` | `mode_selected` or `mode_overridden` | `mode_selected` |
| `S3Q_DRILL` | `quiz_graded` | `drilled` |
| `S4_SCAFFOLD` | `scaffolded` | `scaffolded` |
| `S4T_TEACH` | `hint_used` (a rung-3 jump, mode `teach` only) | `taught` |
| `S6_HINT` | `hint_used` | (none — the rung lives in `hint_ceiling`) |
| `S7_VERIFY` | `test_run` | `test_run` |
| `S8_REVIEW` | `review_recorded` | `review_recorded` |
| `S9_LECTURE` | `lecture_written` | `lecture_written`, `textbook_merged` |
| `S10_RECALL` | `quiz_graded` | `recall_quizzed` |
| `S12_RECORD` | `attempt_finished` | `attempt_finished`, then `committed` |

`session_resumed` is the single row entry in this table that adds no `completed_steps` token — a
resumed session's position is unchanged by recording the resume itself.

### The idempotence table

The entry condition for each side-effecting state — the specific defence against a compaction
causing a silent replay:

| state | skip when completed_steps contains | why re-running is harmful |
|---|---|---|
| `S4_SCAFFOLD` | `scaffolded` | would overwrite the user's in-progress solution |
| `S4T_TEACH` | `taught` | would re-teach and silently re-raise an already-granted ceiling |
| `S8_REVIEW` | `review_recorded` | would append a second review event and double-count the signal |
| `S9_LECTURE` | `lecture_written`, `textbook_merged` | would write the note twice and merge the pattern chapter twice; the merge upserts by heading so a repeat is an update rather than a duplicate, but a second `lecture_written` event double-counts the signal |
| `S3Q_DRILL` | `drilled` | would ask a question whose answer the user has since been told at `S9_LECTURE`, and append a second recall signal for one asking |
| `S10_RECALL` | `recall_quizzed` | would append a second `quiz_graded` event for one quiz, inflating the recall signal that `MAST-12` keeps separate from solve performance |
| `S12_RECORD` | `attempt_finished` | would double-count the attempt in every later mastery computation |

### Per-attempt scope

Which of the three new tokens clear on hint reset / re-attempt, and why — authority is
`bin/lib/session.cjs`'s `PER_ATTEMPT_STEPS`, quoted here rather than restated in parallel wording:

- `textbook_merged` and `recall_quizzed` are **per-attempt**: cleared alongside `lecture_written`
  on a re-attempt, so a second attempt legitimately deepens the textbook and re-tests recall
  (D-R04) — safe only because `textbook merge` upserts by the `### <problem title>` heading, so a
  second merge updates that problem's own section rather than duplicating it.
- `drilled` is **not** per-attempt: the drill's answer is revealed at `S9_LECTURE`, so re-asking
  it on a re-attempt would test memory of the answer rather than discrimination.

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
- `S3Q_DRILL`, `S4_SCAFFOLD`, `S8_REVIEW`, `S9_LECTURE`, `S10_RECALL`, and `S12_RECORD` are
  exactly the six states a compacted or crashed session must never silently re-run.
- Session state is never persisted via a `SessionEnd` hook (`DUR-04`): those hooks share a 1.5
  second total budget across all hooks, cannot block, and have their output discarded — silent
  data loss by design. Every write happens at an explicit transition inside the workflow instead.
- Resume is a read-only operation — it reports and continues, it never deletes anything. Only
  `session archive` deletes `current.json` and `CONTINUE-HERE.md`, at clean session end.

## TL;DR

Checkpoint to disk after every state transition with the matching `completed_steps` token, call
`session resume` unprompted at the start of every invocation and trust its answer over the
conversation, and never let a resumed session re-run `S3Q_DRILL`, `S4_SCAFFOLD`, `S8_REVIEW`,
`S9_LECTURE`, `S10_RECALL`, or `S12_RECORD`.

## ELI5

It's a save-game file that gets updated after every level, not just at the end — so if the game
crashes, you reload at the last level you actually finished, and the game doesn't make you replay
a boss fight you already won.
