# Mode Selection

The Phase 1 resolution of "flexible but guided" (`MODE-02`, `MODE-03`): propose-then-confirm,
stated with raw event-log evidence, with override recognised from plain English at any point.
Phase 3 swapped the evidence clause for a mastery band (`MAST-01..12`); the sentence shape and
the turn shape survived that swap unchanged (D-21).

## What is?

Mode selection is the one decision the tutor makes and justifies at the top of every problem —
`teach`, `quiz`, `attempt`, or `reveal` — stated with its evidence, then confirmed or overridden
in a single turn. It is never a menu.

## Info

The four modes are exactly `teach`, `quiz`, `attempt`, `reveal`.

### Propose-then-confirm (D-20)

1. **Gather mastery bands, not raw evidence** — Phase 3 computes a band per pattern (`MAST-05`):
   `node bin/katana-tools.cjs state read --patterns` (canonical invocation shape) plus
   `node bin/katana-tools.cjs state read --problem <slug>`. The usable facts are prior attempts
   on this problem, anything logged against its patterns, and the prior hint depth.
2. **Decide the mode yourself**, with this table:

   | evidence | mode |
   |---|---|
   | every one of the problem's patterns has `obs_solve == 0` (no prior exposure) | `teach` |
   | at least one pattern has `band` `attempted` or `guided`, and this problem has no attempts yet | `quiz` then `attempt` |
   | this problem was solved before at hint depth 3 or deeper | `quiz` then `attempt` |
   | this problem was solved unaided before, or its pattern's `band` is `independent`/`durable` | `attempt` |
   | three or more failed attempts on this problem | `reveal` then `teach` |

3. **State the decision with the evidence inline, in one sentence a teacher would say.** The
   canonical example:

   > "`sliding-window` is unseen, so: teach, then you code."

   Then ask the user to confirm or name another — one `AskUserQuestion`, once per problem,
   `header: "Mode"` (4 characters, inside the 12-character limit), 2 to 4 options drawn from the
   four mode words. Four options is the hard maximum, and an `Other` row is added automatically,
   so an `Other` option is never authored.
4. **Log it.** On confirmation append `mode_selected` with
   `{"mode":"<m>","evidence":"<the sentence you said>"}`. On a change append `mode_overridden`
   with `{"mode":"<new>","from":"<old>"}`.

### Quick mode (D-10, ONB-03)

- **The first-attempt veto is the overriding rule, checked first:** if **any** of the problem's
  patterns has `obs_solve == 0` in `state read --patterns`, quick mode is **never proposed**, full
  stop. This runs before, and overrides, both triggers below.
- **(a)** **every one** of the problem's patterns has band `independent` or `durable`, regardless of
  difficulty. Not "any one": a multi-pattern problem with one weak pattern must not be waved through
  on the strength of the other. Evaluate with `Array.every` over the catalog record's `patterns`.
- **(b)** the problem's `difficulty` is `easy` (**the catalog stores it lowercase — compare
  case-insensitively**) *and* every one of its patterns has at least one prior finished attempt
  (`obs_solve >= 1`, any outcome). Redundant with the veto, kept explicit as the Easy-specific half.
- It stays a **proposal**: the existing one-word override (`teach`/`quiz`/`attempt`/`reveal`)
  switches in or out of quick mode exactly as it switches session modes today.
- Two notes a future reader needs: staleness decay is applied **before** banding, so a pattern
  untouched for two months decays out of `independent` and quick mode correctly stops being
  proposed; and `state read --patterns` returns `{}` when no mastery snapshot exists, which makes
  every pattern read unseen and quick never get proposed — a fail-safe direction, not a bug to fix.

### Override recognition (D-22, MODE-03)

Recognise an override from any phrasing containing one of the four mode words — "actually just
teach me", "quiz me first", "let me attempt it", "reveal it." Restate the new mode in one line,
append `mode_overridden`, and continue immediately. The override is available at any point in the
problem, not only at the mode step. Treat it with the same plain-English interpretation style as
a hint-ladder escalation ask.

## Key takeaways

- The anti-pattern is named explicitly (`ARCHITECTURE.md` Anti-Pattern 7, `PITFALLS.md` line
  371): **the tutor states a decision and its basis; it does not open with a menu.** "What would
  you like to do?" is the failure mode the user rejected. The step-3 prompt confirms a stated
  decision, which is a different thing, and the difference is the whole product.
- Evidence is always a sentence a teacher would say, inline, before the question — never a bare
  verdict with no reason attached.
- An override is recognised the instant one of the four mode words appears in the user's own
  phrasing, anywhere in the problem, and is logged every time.
- Bands are real as of Phase 3 (`MAST-05`); the mode sentence now names the specific band that
  drove the decision, never a bare evidence dump.
- One `AskUserQuestion` call, once per problem — asking again mid-problem is what makes a session
  feel aimless (`PITFALLS.md` Pitfall 10).

## TL;DR

Decide the mode from the pattern's mastery band, say the decision and the evidence in one teacher
sentence, confirm with one `AskUserQuestion` (header `Mode`, 2-4 of the four words), and log
`mode_selected` or `mode_overridden` whenever the user says one of the four words.

## ELI5

It's like a coach who looks at your last few practice runs, tells you what today's drill is and
why, and lets you swap drills with one word — instead of asking "so, what do you feel like doing
today?" every single time.
