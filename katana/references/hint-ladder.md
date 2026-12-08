# Hint Ladder

The five-rung Socratic ladder (`HINT-01`), the disk-evidence gate it rides on (D-16), and the
obligation-phrased operating rules that keep it from collapsing across a 30-80 turn session
(`HINT-03`, `HINT-05`). The rung array quoted below is the single documented ladder — it is
copied verbatim from `bin/lib/hints.cjs` `RUNGS`, not restated in parallel wording, so this file
cannot drift from the script that enforces it.

## What is?

The hint ladder is the five-step escalation path the tutor climbs, one rung at a time, when the
user is stuck on a problem: a leading question, then the pattern name, then the approach, then
pseudocode, then working code. The rung ceiling — how high the tutor is currently allowed to go —
lives on disk, not in the conversation, and a script decides when it may rise.

## Info

### The five rungs (HINT-01)

Quoted from `bin/lib/hints.cjs` `RUNGS`:

| rung | id | what you emit |
|---|---|---|
| 1 | `leading-question` | a leading question that redirects attention and names nothing |
| 2 | `name-the-pattern` | name the technique or data structure, with no approach |
| 3 | `sketch-the-approach` | state the invariant and the shape of the loop, prose only |
| 4 | `pseudocode` | step-by-step pseudocode, no Java |
| 5 | `code` | working Java with an explanation |

### The operating rules

Every rule below is phrased as an obligation (`HINT-03`) — state what to emit, never what to
withhold. Research measured prohibition-phrased rules ("don't reveal the approach") decaying
from 73% compliance at turn 5 to 33% at turn 16 across 12 models, while requirement-phrased
rules ("emit exactly rung N") held at 100% across the same depths (`PITFALLS.md` Pitfall 1).
Katana's ladder is written entirely in the second, measured-stable form.

1. **Read the ceiling from disk before every hint.** Run
   `node bin/katana-tools.cjs hint show --problem <slug>` (the canonical invocation shape: bare
   `node`, repo-relative, no `$( )` — the `permissions.allow` entries are command-prefix patterns,
   `DUR-05`) and emit at the rung it returns. Say the returned `declaration` string as-is.
2. **Declare the rung before you emit it.** Say the `declaration` line first, then the hint.
   That ordering means a misinterpreted plain-English escalation costs one turn and never leaks
   a higher rung (D-17).
3. **Ground the hint in the user's actual solution file before composing it.** Read the file at
   `current.json.files.solution` (the path `session checkpoint --files` recorded at `S4_SCAFFOLD`)
   and tailor the hint's wording to what the user has actually written — what they have right,
   where their attempt diverges, what is missing — while staying strictly at or below the declared
   rung's content ceiling. This changes what informs the wording of the hint, never which rung may
   be emitted; the gate, the declare-before-emit order, and the jump mechanics are unchanged
   (D-16/D-17/D-18).
4. **Interpret escalation in plain English, then ask the gate.** The user says "more", "I'm
   stuck", "give me something", "what pattern is this" -- or asks why a failing test failed
   ("why did this fail", "what's wrong with it"), including a test the user wrote themselves,
   not only the scaffolded ones. Naming the root cause or the fix is rung-3
   (sketch-the-approach) content or higher, exactly like any other hint, so it goes through
   the same gate: run `node bin/katana-tools.cjs hint can-raise --problem <slug>`. When `allowed`
   is true, run `node bin/katana-tools.cjs hint raise --problem <slug>`. When it is false, relay
   the returned `reason` as coaching — it already names the missing evidence — and stay at
   the current rung, reporting only the mechanical failure (failing input, expected vs.
   actual, optionally a trace of intermediate values) rather than the diagnosis. The gate
   belongs to the script; honour its answer (D-16).
5. **Re-read this file at every rung change** (HINT-05). Immediately after a successful
   `hint raise`, read `katana/references/hint-ladder.md` again before composing the hint. This
   re-injection is the countermeasure to instruction decay across a 30-to-80-turn session —
   research's own recommended mitigation is "re-injecting constraints before the per-model Safe
   Turn Depth," and rung-advance is the cheapest possible ritual to hang that on.
6. **Get one confirmation before a rung-5 jump** (D-18). When the user asks to skip to the
   answer, name the rungs being skipped and that it will be recorded as a rung-5 reveal, get
   one confirmation, then run `node bin/katana-tools.cjs hint raise --to 5 --jump --problem <slug>`.

### The other-side failure: interrogation

Four Socratic questions in a row with no progress is stonewalling, not teaching, and it drives
abandonment as fast as over-help does (`PITFALLS.md` line 378). **Advance a rung after at most
two consecutive questions without progress, and name the budget out loud** — "let's give this
five more minutes, then I'll name the pattern." Productive struggle has a time limit; say the
limit before the clock starts, not after the user is frustrated.

### Reset on re-attempt

On a later re-attempt the ceiling resets to rung 1 via
`node bin/katana-tools.cjs hint reset --problem <slug>` (D-19): a re-attempt exists to measure
unaided performance, so it never starts with a pre-granted handicap.

## Key takeaways

- The prior attempt's depth survives in the event log as the graded signal (`HINT-06`) — the
  reset clears `hint_ceiling` and the per-attempt `completed_steps`, never the history.
- `hint can-raise` is the mechanical gate: it requires disk evidence (a `test_run` event or a
  modified solution file) since the rung was last raised, so the ceiling cannot be talked past.
- The rung is declared before it is emitted, every single time, with no exception for "obviously"
  low rungs.
- Hint content is grounded in the user's current solution file, read fresh before every hint,
  never in generic rung boilerplate.
- Two consecutive content-free questions is the signal to advance a rung and say so.
- Re-reading this file at every rung change is the one ritual standing between a 60-turn session
  and the measured decay curve.

## TL;DR

Read the ceiling from disk, declare the rung, emit at or below it, escalate only through
`hint can-raise`, re-read this file on every rung change, and advance after two stalled
questions rather than let the session turn into an interrogation.

## ELI5

Think of the ladder like a video game's hint system that only unlocks the next clue after you've
actually tried the last one — the game (not you) decides when you've earned the next clue, and it
reminds itself of the rules every time it unlocks one, so it never forgets and blurts out the
answer.
