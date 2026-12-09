# Problem Note Template

`LECT-01`, `LECT-02`, `LECT-06`'s output contract: the per-problem session note written to
`<dataRepo>/knowledge/problems/<slug>.md` at `S9_LECTURE`, under the five-section contract from
`katana/references/md-section-contract.md`.

<template>
---
problem: {{SLUG}}
title: {{TITLE}}
patterns: [{{PATTERNS}}]
difficulty: {{DIFFICULTY}}
attempt: {{ATTEMPT_NO}}
outcome: {{OUTCOME}}
max_hint_depth: {{MAX_HINT_DEPTH}}
verdict: {{VERDICT}}
date: {{DATE}}
solution: {{SOLUTION_PATH}}
url: {{URL}}
---

## What is?

{{WHAT_IS}}

## Info

{{INFO}}

### Mistakes and counterexamples

{{MISTAKES}}

### Reference solution

{{REFERENCE_SOLUTION}}

### Say it in an interview

{{INTERVIEW_FRAMING}}

## Key takeaways

{{KEY_TAKEAWAYS}}

## TL;DR

{{TLDR}}

## ELI5

{{ELI5}}
</template>

<guidelines>

- The pattern label is **welcome here** — this file is written after the attempt, so naming the
  pattern is the entire point. The no-pattern-label rule belongs to `problem-presentation.md`,
  not this one.
- `{{INFO}}` is where the lecture lives: the mechanism, the invariant that makes it work, the
  complexity with the dominating operation named, and the specific mistake this attempt made.
  `## Info` as a whole — the mechanism/invariant/complexity prose plus the three new H3
  sub-sections below — shares one 40-line total cap, per `md-section-contract.md` (the budget
  does not grow; it is now shared, not prose-only).
- `{{MISTAKES}}` ("### Mistakes and counterexamples") — **omit the entire sub-section, heading
  included, when there was no failing attempt this session** (not the scaffolded placeholders
  failing before the user's code exists; a real failure of the user's own solution, or a
  user-added test, at any point this attempt). Never write a "no mistakes this time" filler line
  in its place — just drop the whole sub-section. When present, content is real failing input(s)
  from this attempt (a user-added test and/or the differential test's first failing input), each
  as expected vs. actual with a one-line reason.
- `{{REFERENCE_SOLUTION}}` ("### Reference solution") is a fenced ```java block, at most 15
  non-blank lines including both fence delimiter lines (so at most 13 lines of actual Java),
  implementing the optimal approach, written fresh by the lecturer — never copied from the user's
  solution file, the catalog, or any third-party source.
- `{{INTERVIEW_FRAMING}}` ("### Say it in an interview") is 3 to 4 lines of English covering, in
  order: the clarifying question to ask, the brute-force approach and its cost, the optimal idea,
  and the complexity with its dominating operation — combine two short items on one line if
  needed to stay within 4 lines.
- **Budget math**, since all of `## Info` shares the ONE existing 40-line total cap (the
  `md-section-contract.md` problem-note row has no per-H3-sub-section cap, only the 40-line
  total): mechanism/invariant/complexity prose target 10-14 lines; Mistakes (when present) target
  at most 6 lines including its heading; Reference solution at most 15 lines including its
  heading and both fences; Say it in an interview at most 5 lines including its heading. When the
  budget is tight, cut the mechanism prose, never the new content.
- `{{KEY_TAKEAWAYS}}` is 3 to 6 bullets of **transferable triggers** — "when you see a
  contiguous-subarray constraint, reach for a window" — not a summary of this problem.
- **No body section narrates the session.** Hint rungs taken, how many hints were used, whether a
  hint was accepted but not yet implemented — none of that belongs in `{{INFO}}`,
  `{{KEY_TAKEAWAYS}}`, `{{TLDR}}`, or `{{ELI5}}`. That is exactly what `attempt`/`outcome`/
  `max_hint_depth` in the frontmatter exist for. This file is restudy material, read later with no
  memory of the session that produced it — every body section should read as pattern-reference
  content, true regardless of which attempt wrote it.
- `{{TLDR}}` and `{{ELI5}}` are the load-bearing recall sections. Write them last and keep them
  to 4 lines each.
- **Write no third-party statement text into this file.** Reference `{{SLUG}}` and the canonical
  URL. The same rule applies to `{{REFERENCE_SOLUTION}}` — fresh code, never copied. The
  pre-commit hook will reject a commit that violates this, which is a slow way to find
  out (`PRES-03`).
- The Phase 2 additions are named here so the shape is stable: the per-pattern textbook merge is
  `LECT-03`/`LECT-04`/`LECT-05` and the machine section validator is `LECT-07`. Phase 1 writes
  this one file only.

</guidelines>
