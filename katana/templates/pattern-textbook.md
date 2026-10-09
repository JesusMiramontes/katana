# Pattern Textbook Template

`LECT-03`, `LECT-04`, `LECT-05`, `LECT-08`'s output contract: the per-pattern textbook file
written once, at stub-creation time, to `<dataRepo>/knowledge/patterns/<pattern>.md`, and
thereafter never rewritten wholesale. The stub is created once per pattern by
`node bin/katana-tools.cjs textbook init-stubs`, and every lecture after that calls
`node bin/katana-tools.cjs textbook merge` to upsert exactly one `### <Problem Title>`
sub-section (`LECT-06`). The file this template produces is governed by
`katana/references/md-section-contract.md` under the `knowledge/patterns/*.md` file class —
the same five `## ` headings as every other governed file, with a per-file-class `## Info`
budget restated under D-R03 to allow accretion.

<template>
---
pattern: {{PATTERN}}
name: {{PATTERN_NAME}}
problems_covered: []
updated: {{DATE}}
---

## What is?

{{WHAT_IS}}

## Info

### How to recognise it

{{RECOGNITION}}

## Key takeaways

- {{SEED_TAKEAWAY}}

## TL;DR

{{TLDR}}

## ELI5

{{ELI5}}
</template>

<guidelines>

- The upsert key is **the `### <Problem Title>` heading text** (D-R02). Every problem lectured
  against this pattern contributes exactly one `###` sub-section under `## Info`, titled with the
  catalog record's `title` field verbatim. A second merge for the same problem (a re-attempt)
  replaces that one sub-section in place and touches no other content in the file. This is what
  makes "every earlier paragraph is still there and nothing is duplicated" a mechanical guarantee
  of `katana-tools textbook merge` rather than something entrusted to an LLM's good intentions on
  a whole-file rewrite.
- **Budget: at most 8 non-blank lines per `###` sub-section, and no total line cap on `## Info`**
  (D-R03, amending the flat 40-line budget in `md-section-contract.md` for this file class only —
  a flat cap and an accreting textbook are mathematically incompatible past ~10 problems per
  pattern). If a problem's insight does not fit in 8 lines, cut the insight, never the per-section
  budget, and never an earlier sub-section.
- `{{WHAT_IS}}`, `{{TLDR}}`, `{{ELI5}}`, and `{{RECOGNITION}}` (the seeded
  `### How to recognise it` sub-section) are **written once at stub-creation time** and only
  rarely revised thereafter. `## Info` (via the per-problem `###` sub-sections) and
  `## Key takeaways` are the two sections that accrete across the pattern's lifetime — every
  other section stays close to what it was at stub time.
- `{{PATTERN}}` is the catalog slug (`sliding-window`), used verbatim in frontmatter and the file
  path. `{{PATTERN_NAME}}` is the human-facing display name from `catalog/patterns.json`
  (`"Sliding Window"`). `{{DATE}}` is the stub-creation date, re-stamped by `textbook merge` on
  every upsert so `updated` always reflects the last write.
- `{{SEED_TAKEAWAY}}` is the **first** bullet under `## Key takeaways`, written at stub time from
  the pattern's own definition (not from any one problem) so `## Key takeaways` is never empty.
  Later bullets are added by `textbook merge`, one per problem that teaches a genuinely new
  transferable trigger — "when you see a contiguous-subarray constraint, reach for a window" — not
  a restatement of a problem already covered.
- **`## Key takeaways` is 3 to 6 bullets per 5 problems covered, hard cap 12 bullets total.** A new
  problem adds a takeaway bullet only when it teaches a genuinely new trigger the list does not
  already carry; a second worked example of a trigger already listed belongs in that problem's
  own `###` sub-section under `## Info`, not in a duplicate bullet here.
- `## Info` is **not empty in a freshly-created stub.** It carries exactly one seeded
  `### How to recognise it` sub-section (<= 8 non-blank lines), written at stub time from the
  pattern's definition, with no problem-specific content yet. This makes the stub a valid governed
  file from the moment it is created — `EMPTY_SECTION` is never a legitimate state for this file
  class, so `LECT-07`'s validator (Phase 2) needs no stub-specific exemption. The first
  problem-keyed `###` sub-section is added by the first `textbook merge`, alongside this seeded
  one, which is never removed.
- **Never rewrite or regenerate this file wholesale** (ARCHITECTURE.md Anti-Pattern 6 — the exact
  failure mode D-06 was chosen to avoid). The only sanctioned mutation after stub creation is
  `katana-tools textbook merge`, which reads the current file, upserts one keyed `###`
  sub-section (plus, rarely, one new `## Key takeaways` bullet), validates the result against
  `md-section-contract.md`'s per-file-class budget, and writes atomically
  (`atomicWriteFileSync`: write to a `.tmp.<pid>` path, then `rename`). A plain `Write` of the
  whole file is how accumulated understanding gets silently destroyed — a crash mid-merge must
  leave the previous valid textbook intact, which only the read-upsert-validate-atomic-write path
  guarantees.
- **Write no third-party problem statement text into this file.** Every `###` sub-section is
  composed from the catalog record's `restatement`, `signature`, and `constraints` fields only,
  never from pasted LeetCode wording — the same `PRES-03` legal constraint `problem-note.md`
  states, and the pre-commit hook is the backstop here too.
- `<dataRepo>` above is a literal placeholder token, never the resolved private-repo path — that
  path lives only in the gitignored `.katana.local.json` and must never be written into a
  committed file (CLAUDE.md House Rules).

### Example rendering (two problems merged into `sliding-window`)

This is illustrative only — composed from the project's own prose about sliding windows, not
LeetCode wording, and not parsed by any validator run against this template file itself:

```markdown
---
pattern: sliding-window
name: Sliding Window
problems_covered: [longest-substring-no-repeat, minimum-window-substring]
updated: 2026-10-14
---

## What is?

A technique for scanning a contiguous run of elements with two indices that only ever move
forward, avoiding the nested-loop rescan a naive approach would do.

## Info

### How to recognise it

- The constraint mentions a contiguous subarray, substring, or "window" of elements.
- A brute force would recheck overlapping ranges with a nested loop.
- The answer only ever needs to grow or shrink one end of a range at a time.

### Longest Substring Without Repeating Characters
- Invariant: the window contains no duplicate; shrink from the left until it holds again.
- Dominating operation: one `HashMap.put` per character, each O(1) -> O(n) overall.
- Mistake made: advanced `left` by one instead of jumping past the duplicate's last index.

### Minimum Window Substring
- Invariant: the window is valid once every required count is satisfied; then shrink greedily.
- Dominating operation: each index enters and leaves the window at most once -> O(n).

## Key takeaways

- Contiguous-subarray or substring constraint -> reach for a window before reaching for a nested
  loop.
- Two indices that only ever move forward is the signature of an O(n) window.

## TL;DR

A window with two forward-only indices turns an O(n^2) rescan into an O(n) scan whenever the
constraint is about a contiguous run of elements.

## ELI5

It's like reading a sentence through a sliding magnifying glass that only ever slides right,
widening or narrowing to keep exactly the right words in view.
```

</guidelines>
