# Quiz Authoring

`QUIZ-01` through `QUIZ-09`: the single quiz spec read by three call sites — `S3Q_DRILL`,
`S10_RECALL`, and `/katana-quiz` — and none of them restates it, exactly as `hint-ladder.md` is
read at `S6_HINT` without being duplicated. It is read with the `Read` tool at the top of each of
those steps, every time.

## What is?

The quiz engine is the one spec for every MCQ and free-recall question Katana asks: four question
kinds, where each kind's answer key comes from, the distractor obligation, the `AskUserQuestion`
shaping limits, and the `quiz_graded` payload.

## Info

### The question kinds and where their keys come from (QUIZ-02..07)

| kind | header (<=12 chars) | key source | distractor source |
|---|---|---|---|
| approach-selection (`QUIZ-02`) | `Approach` | `record.patterns[0]` | 3 other pattern names from `catalog patterns`, chosen as plausible-for-the-shape |
| complexity-with-traps (`QUIZ-03`) | `Complexity` | `record.optimal_time` / `record.optimal_space` | complexity classes named inside `record.common_wrong_approaches`, plus one off-by-one-class variant |
| edge-case-in-a-snippet (`QUIZ-04`) | `Edge case` | one entry of `record.required_edge_cases` | the other `required_edge_cases` entries |
| post-lecture recall (`QUIZ-05`) | `Recall` | a bullet from the just-written note's `## Key takeaways` | **default:** a takeaway from a *different* pattern's textbook, chosen as a plausible-but-wrong-pattern misconception. **Fallback** (only when no other pattern has a textbook yet, e.g. this is the user's first pattern): the note's own other bullets — but then the question must name the specific sub-topic the key bullet covers ("which takeaway is about the counting invariant specifically"), never a generic "which is the core takeaway", so the fallback distractor is wrong for being off-topic rather than merely secondary |
| free recall (`QUIZ-06`) | prose turn, no header | the same sources, judged by the tutor | n/a |

### The operating rules

Phrased as obligations, never prohibitions — research measured prohibition-phrased rules decaying
across a long session while requirement-phrased rules held at 100% (`hint-ladder.md` lines 30-36).

1. **Name the field every key came from.** Every question's key traces to a named catalog field or
   note section (`QUIZ-07`), and the field name goes into the `key_sources` array of the
   `quiz_graded` payload. If you cannot name the field, ask a different question.
2. **Make every distractor a named misconception traceable to a catalog field.**
   `common_wrong_approaches` for approach and complexity; a sibling `required_edge_cases` entry for
   edge-case; for recall, default to a different pattern's textbook takeaway (plausible but wrong
   pattern), falling back to the note's own other bullets keyed to the *named sub-topic* — never
   "the core takeaway" generically — only when no other pattern has a textbook yet. If three
   distractors cannot be found, ask fewer questions rather than inventing filler.
3. **Shape every MCQ to the limits** (`QUIZ-08`): 1 to 4 questions per `AskUserQuestion` call, 2 to
   4 options per question, `header` at most 12 characters, question strings distinct within a
   batch. The `Other` row is added by the UI, so an `Other` option is never authored — see
   `katana/references/mode-selection.md` for that rule; it is not restated here.
4. **Randomise which option index is correct.** Do not place the key first or last every time.
5. **Deliver free recall as a plain prose turn** (`QUIZ-06`, D-03): one batched
   `AskUserQuestion` for up to 4 MCQs, then one plain-text turn asking the user to state the
   invariant or the trigger in their own words. Judge the prose answer `pass` / `partial` / `fail`
   — three-valued, for the same drift reason the code verdict is three-valued.
6. **Record every quiz** (`QUIZ-09`) with the exact invocation (canonical shape: bare `node`,
   repo-relative, no `$( )`):

```bash
node bin/katana-tools.cjs state append --type quiz_graded --problem <slug> --patterns <pattern> --json '{"entry":"<entry>","kinds":["approach","complexity","edge-case","free-recall"],"asked":<n>,"correct":<n>,"free_recall":"pass|partial|fail","key_sources":["catalog:optimal_time","catalog:required_edge_cases"]}'
```

   `entry` is `discrimination` | `post-lecture` | `prove-recall`. For `/katana-quiz` with no
   specific problem, omit `--problem` and pass `--patterns` only.

   **Each flag decides which aggregate sees the event** — `bin/lib/state.cjs` omits an absent flag
   entirely, and the per-problem fold (`e.problem`) and per-pattern fold (`e.patterns`) select
   independently. So:

   | append shape | reaches |
   |---|---|
   | `--problem <slug> --patterns <pattern>` (`discrimination`, `post-lecture`) | both the per-problem fold (`state read --problem <slug>`) and the per-pattern fold — omitting `--problem` here leaves `quiz_attempts` / `last_free_recall` invisible to that problem forever |
   | `--patterns <pattern>` only, no `--problem` (`prove-recall`) | the per-pattern fold only, **by design** — there is no problem to attribute it to, and inventing one would credit recall work to a problem the user did not touch |

   An event appended without `--problem` for a problem-scoped quiz is invisible to `state read
   --problem <slug>`.

### Quick mode (D-12)

In quick mode `S10_RECALL` asks **zero MCQs** — the shaping limits above govern the full-mode batch
only. The recall quiz collapses to the single pattern-trigger question, asked in exactly these
words: *"What in this problem told you to use `<pattern>`, and what invariant does the loop
maintain?"* — chosen to test transfer to an unseen problem rather than recall of this problem's
numbers; the complexity question is dropped because `S7_VERIFY` already states complexity
pre-review. Judge it `pass` / `partial` / `fail`, exactly as full-mode free recall is judged, and
record it with `{"kinds":["free-recall"],"asked":0,"correct":0}` — no MCQs asked, no ratio to
suppress.

### The three entry points

One step entered exactly once, not two steps and not two passes: the mode chosen at `S3_MODE`
decides the question count and nothing else. The step sits after `S3_MODE` precisely so it can
know the mode; `session.cjs`'s monotonic-forward state guard discards an earlier `--state`, so a
backward re-entry from `S4_SCAFFOLD` would silently skip the drill on resume.

```
| entry point | step | entry value | shape | feedback |
|---|---|---|---|---|
| discrimination drill (D-01) | `S3Q_DRILL`, after mode selection, before the scaffold | `discrimination` | 1 MCQ, `header: "Approach"` | **withheld until after the attempt** (D-R01) |
| quiz mode (D-R06) | the same `S3Q_DRILL` step, when the mode selected at `S3_MODE` is `quiz` | `discrimination` | 3-4 MCQs across kinds, then proceed into the normal attempt | withheld until after the attempt |
| post-lecture recall | `S10_RECALL`, after the note is written | `post-lecture` | up to 4 batched MCQs, then 1 prose free-recall turn | immediate |
| prove-recall (D-02) | `/katana-quiz <pattern>` | `prove-recall` | up to 4 batched MCQs, then 1 prose free-recall turn; no coding | immediate |
```

### The withholding rule (D-R01)

> At `S3Q_DRILL`, deliver the question, record the answer, and **say out loud that you are not
> revealing whether it was right yet, and why** — telling the user the technique now would hand
> over hint-ladder rung 2 ("name the technique or data structure") before they have written a line,
> outside the on-disk gate. Reveal the answer at `S9_LECTURE`, where the pattern label is already
> welcome. A correct answer is the user's own knowledge and a wrong answer reveals nothing, so
> neither raises the ceiling: **the drill never calls `hint raise` or `hint can-raise`, and never
> appends a `hint_used` event.**

### The other-side failure: a question whose author did not know the answer

All four complexity distractors plausible, or the key being the only grammatical option, means the
question tests reading rather than knowledge. Ask fewer, better questions.

## Key takeaways

- Keys trace to a named catalog field or note section, or the question is not asked.
- Distractors are named misconceptions traceable to a catalog field, not filler.
- The drill at `S3Q_DRILL` withholds its answer because the ladder's credibility is worth more than
  immediate feedback, and it never touches the hint gate.
- Free recall is a plain prose turn because the MCQ surface has no free-text channel and
  recognition is not recall.
- A quiz tied to a problem must carry both `--problem` and `--patterns`; a pattern-wide quiz
  carries `--patterns` only, by design.
- All four distractors being plausible means the author did not know the answer either — ask fewer
  questions instead.

## TL;DR

Four MCQ kinds plus one free-recall turn, each key traced to a catalog field or note section, each
distractor a named misconception, shaped to the `AskUserQuestion` limits, recorded via
`quiz_graded` with the right append flags for whichever of the three entry points asked.

## ELI5

It's one rulebook for every pop quiz the tutor gives you — where each right answer comes from,
how the wrong answers have to be believable wrong answers, and how the result gets written down —
so three different moments in the app all quiz you the same honest way.
