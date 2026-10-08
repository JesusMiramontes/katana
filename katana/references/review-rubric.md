# Review Rubric

`GRADE-01`/`GRADE-03`/`GRADE-04`'s scoring reference, loaded verbatim by `katana-code-reviewer`
at S8_REVIEW. Never paraphrased inline in the agent's own prompt - PITFALLS.md Pitfall 7 names
prompt-variance as the largest source of verdict-variance, so this file is the one canonical copy.

## What is?

This is the **minimal Phase 1 rubric**: the verdict vocabulary plus the evidence-before-verdict
ordering that `GRADE-01`/`GRADE-03`/`GRADE-04` need to score against. `GRADE-02` - the committed
rubric with fixed per-level written anchors, shared by code review and interview scoring - is
**Phase 2**, and Phase 3's `INT-04` consumes that Phase 2 version unchanged. Treat everything
below as the honest minimum, not the final contract.

## Info

### Verdict vocabulary

The single definition (`GRADE-04` - `NOT-VERIFIED` is first-class, not a soft fail):

| verdict | means |
|---|---|
| `PASS` | tests ran, all passed, and the solution is a real implementation |
| `FAIL` | tests ran and at least one failed or errored |
| `NOT-VERIFIED` | there is no trustworthy mechanical evidence either way |

`NOT-VERIFIED` is **not** a soft FAIL and **not** a soft PASS. It is the honest answer when the
evidence is absent, and it is the single most important of the three because the alternative is
a false PASS, which PITFALLS.md line 323 calls the worst failure in this system.

### Ordering rule (`GRADE-03`)

Inputs traced, then the failing input, then the verdict - in that order, always. This is an
obligation, not a style preference: mechanical results first, assessment second, because
flattery stated before evidence is noticed and discounts everything that follows it.

### The three Phase 1 dimensions

Named without per-level written anchors - anchors are `GRADE-02`, Phase 2.

| dimension | counts | does not count |
|---|---|---|
| `correctness` | passes the test cases a reasonable interviewer would actually try, against the catalog's `required_edge_cases` | passing only the happy path while an edge case silently fails |
| `complexity` | the stated Big-O matches the actual code, with the dominating operation named (a nested `contains`, an `indexOf` in a loop, string concatenation in a loop) | asserting a complexity class without naming what operation produces it |
| `idiomatic Java` | naming, structure, and standard-library use a working Java developer would recognize as normal | nitpicking style that has no bearing on correctness, complexity, or clarity |

## Key takeaways

- `NOT-VERIFIED` is not a soft FAIL and not a soft PASS - it is the honest answer to absent
  evidence, and the worst outcome this rubric exists to prevent is a false `PASS`.
- Inputs traced, then the failing input, then the verdict - always in that order.
- `correctness`, `complexity`, `idiomatic Java` are the three Phase 1 dimensions, scored without
  written anchors.
- Four deferrals to Phase 2, named so nothing here is mistaken for final: `GRADE-02` (written
  anchors, shared with interview scoring), `GRADE-05` (the tutor states its complexity verdict
  before the user states theirs), `GRADE-06` (complexity checked against the catalog's curated
  optimum plus a Java operation-cost reference), `GRADE-07` (review covering correctness,
  complexity and idiomatic Java beyond what tests catch).
- This file is loaded verbatim, never paraphrased inline, because prompt variance is verdict
  variance (PITFALLS.md Pitfall 7).

## TL;DR

Three verdicts (`PASS`/`FAIL`/`NOT-VERIFIED`, with `NOT-VERIFIED` first-class and never a soft
fail), evidence stated before the verdict, three unanchored dimensions
(`correctness`/`complexity`/`idiomatic Java`) for now - written anchors, complexity-vs-catalog
checking, and pre-user complexity statements all land in Phase 2 as `GRADE-02`/`05`/`06`/`07`.

## ELI5

It's a report card with three grades and no partial credit cheating: you have to show your work
(which tests you ran, what broke) before you write the grade, and "I couldn't check" is a real,
honest grade - not a secret fail or a secret pass.
