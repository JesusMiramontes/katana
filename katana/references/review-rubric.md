# Review Rubric

`GRADE-01`/`GRADE-03`/`GRADE-04`'s scoring reference, loaded verbatim by `katana-code-reviewer`
at S8_REVIEW. Never paraphrased inline in the agent's own prompt - PITFALLS.md Pitfall 7 names
prompt-variance as the largest source of verdict-variance, so this file is the one canonical copy.

## What is?

`katana-code-reviewer`'s scoring reference: the verdict vocabulary, the evidence-before-verdict
ordering, and five behavioural, catalog-anchored levels per dimension (`GRADE-02`). Phase 3's
`INT-04` consumes this file unchanged for interview scoring.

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

The five levels below are per-dimension detail **attached to** the verdict, never a replacement
for it, and are **never averaged into a score** - a submission that `FAIL`s is `FAIL`, regardless
of how high its dimension levels read.

### The three dimensions

| dimension | counts | does not count |
|---|---|---|
| `correctness` | passes the test cases a reasonable interviewer would actually try, against the catalog's `required_edge_cases` | passing only the happy path while an edge case silently fails |
| `complexity` | the stated Big-O matches the actual code, with the dominating operation named (a nested `contains`, an `indexOf` in a loop, string concatenation in a loop) | asserting a complexity class without naming what operation produces it |
| `idiomatic Java` | naming, structure, and standard-library use a working Java developer would recognize as normal | nitpicking style that has no bearing on correctness, complexity, or clarity |

### The five levels

The ladder stated once, so it does not have to be restated per dimension:

- level 5 - the dimension's target behaviour is fully present, with evidence the reviewer can
  cite at a file and line.
- level 4 - target behaviour present with one named gap that does not change the verdict.
- level 3 - target behaviour partially present: one observable defect a reasonable interviewer
  would ask about.
- level 2 - target behaviour largely absent: a specific, citable defect.
- level 1 - the dimension's named failure mode (the `does not count` column) is what the
  submission actually does.

Two hard rules, phrased as obligations:

- **Every level cites its evidence.** Emit `complexity: level 3 - states O(n) but the dominating
  operation is \`ArrayList.contains\` inside the loop (Solution.java:24)`. An uncited level is not
  a level.
- **Every anchor is an observable behaviour, not an adjective.** The words `good`, `solid`,
  `clean` and `excellent` do not appear in any anchor. Two anchors must not both be able to
  describe the same submission.

### The anchors

One row per dimension, one column per level, each cell a short observable behaviour:

| dimension | 5 | 4 | 3 | 2 | 1 |
|---|---|---|---|---|---|
| `correctness` | every entry in the catalog's `required_edge_cases` is exercised and passes | every `required_edge_cases` entry passes except one, named, that does not change the verdict | most `required_edge_cases` entries pass but one fails silently, named | several `required_edge_cases` entries fail, named | only the happy path passes while every `required_edge_cases` entry fails silently |
| `complexity` | states a class, names the single dominating operation with its file and line, that operation matches the code, and the class equals the catalog's `optimal_time` | names the dominating operation with file and line and it matches the code, but the class is one class off `optimal_time`, and the gap is stated | states a class that matches the code but names no dominating operation, or names one that is not the dominant cost | states a class the code contradicts - e.g. claims O(n) while a linear-cost call from `katana/references/java-operation-costs.md` runs inside the loop at a named line | states no complexity at all, or asserts a class with neither an operation nor a line |
| `idiomatic Java` | naming, structure, and standard-library use all read as a working Java developer's normal code, with no named exception | one named exception in naming, structure, or standard-library use, with no bearing on correctness or complexity | a specific, named structural or naming choice a reviewer would flag in a real review | multiple named structural or naming choices a reviewer would flag | the code's naming or structure actively obscures what a `common_wrong_approaches` entry would predict |

Anchor to the catalog, not to taste - the per-problem curated data does the discriminating
(PITFALLS Pitfall 7).

### The persisted shape

The orchestrator appends the levels with the verdict so two sessions can be compared:

```bash
node bin/katana-tools.cjs state append --type review_recorded --problem <slug> --patterns <pattern> --json '{"verdict":"PASS","dimensions":{"correctness":4,"complexity":3,"idiomatic_java":4}}'
```

The three payload keys, exact: `correctness`, `complexity`, `idiomatic_java` (snake_case for the
Java one - a JSON key with a space is a footgun).

**`--problem <slug>` is not optional.** `bin/lib/state.cjs` omits the `problem` key entirely when
the flag is absent, and both per-problem replay paths select on it. An event appended without
`--problem` is invisible to `state read --problem <slug>`, and `last_review_dimensions` stays
`null` forever - without `--problem` the levels are written to the log and can never be read back
by problem, making the two-session comparison criterion 5 asks for impossible. `--patterns
<pattern>` is required too, so the pattern-level aggregates see the verdict.

## Key takeaways

- `NOT-VERIFIED` is not a soft FAIL and not a soft PASS - it is the honest answer to absent
  evidence, and the worst outcome this rubric exists to prevent is a false `PASS`.
- Inputs traced, then the failing input, then the verdict - always in that order.
- `GRADE-02`/`05`/`06`/`07` have landed: fifteen behavioural anchors live here (`### The
  anchors`), the Java operation-cost reference lives at
  `katana/references/java-operation-costs.md`, and the tutor's pre-user complexity statement
  lives in `katana/workflows/session.md` at `S7_VERIFY`.
- A fourth `communication` dimension is Phase 3's `INT-04` (D-05) and is deliberately **not**
  present here - this file stays at three dimensions.
- The five levels are detail attached to the verdict and are never averaged into a score.
- This file is loaded verbatim, never paraphrased inline, because prompt variance is verdict
  variance (PITFALLS.md Pitfall 7).

## TL;DR

Three verdicts (`PASS`/`FAIL`/`NOT-VERIFIED`, with `NOT-VERIFIED` first-class and never a soft
fail), evidence stated before the verdict, three dimensions (`correctness`/`complexity`/`idiomatic
Java`) each with five behavioural, catalog-anchored, evidence-citing levels attached to - never
averaged into - the verdict.

## ELI5

It's a report card with three grades and no partial credit cheating: you have to show your work
(which tests you ran, what broke) before you write the grade, and "I couldn't check" is a real,
honest grade - not a secret fail or a secret pass.
