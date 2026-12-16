# Review mode and follow-ups

## What is?

How a re-solve of an already-solved problem (`/katana-review`) and an optional recruiter-style
variation (`/katana-followup`) reuse the normal session loop, what they record, and the rule that
keeps a follow-up from ever changing the user's results.

## Info

### The flow field

`current.json` carries `flow`: `session`, `review` or `followup`. It is written once, by
`review start` / `followup start`, together with the run's `session_started` event, and no
checkpoint can change it. `session resume` and `CONTINUE-HERE.md` report it, so a `/clear` always
resumes the right workflow. `session.md` resumes a review; it refuses to finish a follow-up.

### Review mode

- `review list` / `review suggest` read `events.jsonl` (never `mastery.json`). Grades are words:
  outcome, hint rung, verdict, the three reviewer levels. Events from before per-event `problem`
  tagging are attributed only when their session names exactly one problem.
- `review prepare` (at `S4_SCAFFOLD`) moves the solution to
  `practice/archive/<slug>/<stamp>-<Class>.java.txt`, scaffolds a fresh stub and keeps the test.
  It records an intent first, so a crash at any point is adopted on re-run.
- `S11R_COMPARE`: `review blind-pair` writes A/B copies (comments stripped, random order) under
  `state/scratch/blind-*`; the mapping is only on stdout. `katana-solution-comparer` reads A, B,
  the catalog record and the two references, nothing else.
- `review restore` is a hash-guarded swap: today's file is archived (`-new-`) before the earlier
  one comes back. Allowed after the comparison, or with `--abandon`.
- A review's `attempt_finished` counts toward mastery like any re-solve.

### Event payloads

| event | payload keys |
|---|---|
| `review_compared` | `archive`, `winner` (`new`/`old`/`tie`), `reasons` (≤3), `identical`, `kept`, `baseline`, `new_dimensions` |
| `followup_finished` | `followup_id`, `constraint`, `method`, `outcome` (also `declined`), `max_hint_depth`, `verdict`, `dimensions` |

Neither is appended with `--patterns`: neither is practice on the pattern.

### The follow-up isolation rule

While `flow` is `followup`, `state append` stamps `flow: "followup"` and `variant` onto the
follow-up's own events only: the event types it emits, on its own problem, plus session lifecycle
events. `readEvents()` drops stamped events, so mastery, session stats, the knowledge index and
note frontmatter never see them; the hint gate and `hint show` read only same-variant events.
`state append --standalone` ignores `current.json` entirely, for other workflows.

## Key takeaways

- The flow lives on disk, set once at the start of a run, never in a prompt flag.
- Nothing deletes a solution: prepare and restore move files into `practice/archive/`.
- The comparer is blind by construction: A/B order is random and the mapping never touches disk.
- A follow-up's events are stamped by the CLI and invisible to every results reader.
- Reviews count toward mastery; follow-ups never do, but whether one was done is tracked.

## TL;DR

Review = put the old file aside, solve again through the normal loop, compare blind. Follow-up =
a variation in its own class, same loop, stamped so it never touches results.

## ELI5

Review is redoing an old homework page with the answer sheet folded away, then asking a neutral
friend which page is better. A follow-up is a bonus question on a separate sheet that never
changes your grade, but the teacher notes that you tried it.
