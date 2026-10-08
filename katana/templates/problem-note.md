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
---

## What is?

{{WHAT_IS}}

## Info

{{INFO}}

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
  Budget 40 lines, per `md-section-contract.md`.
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
  URL. The pre-commit hook will reject a commit that violates this, which is a slow way to find
  out (`PRES-03`).
- The Phase 2 additions are named here so the shape is stable: the per-pattern textbook merge is
  `LECT-03`/`LECT-04`/`LECT-05` and the machine section validator is `LECT-07`. Phase 1 writes
  this one file only.

</guidelines>
