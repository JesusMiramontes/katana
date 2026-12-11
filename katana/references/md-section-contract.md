# Markdown Section Contract

`LECT-06`'s contract, applying from the very first note: every generated teaching/reference
markdown file carries exactly five `H2` headings, in this order, and nothing else at `H2`.

## What is?

The section contract is the fixed shape every generated teaching or reference markdown file
must take — `What is?`, `Info`, `Key takeaways`, `TL;DR`, `ELI5` — short but complete, so a reader
can skim the top for the gist or the bottom for what to remember, every time, in every file.

## Info

The five headings, in order: `What is?`, `Info`, `Key takeaways`, `TL;DR`, `ELI5` — each written
as an `H2` (`##`) in the generated file, and nothing else at `H2`.

### Per-section job and length budget

"Short but complete and well organized" is the user's explicit formatting requirement, and an
unbounded section defeats it. The budget is per file class (D-R03), not flat, because the bounded
unit differs by class — one problem's worth of insight, one rule-set, or one accreting textbook:

| file class | What is? | Info | Key takeaways | TL;DR | ELI5 |
|---|---|---|---|---|---|
| `knowledge/problems/*.md` | at most 3 lines | at most 40 lines | 3 to 6 bullets | at most 4 lines | at most 4 lines |
| `katana/references/*.md` | at most 3 lines | at most 36 lines per `###` sub-section, and at most 80 lines in total | 3 to 6 bullets | at most 4 lines | at most 4 lines |
| `knowledge/patterns/*.md` (the accreting per-pattern textbook) | at most 3 lines | at most 8 lines per `###` sub-section, no total cap | 3 to 6 bullets per 5 problems covered, hard cap 12 bullets | at most 4 lines | at most 4 lines |

**The reference row's numbers are measured, not guessed.** Non-blank `## Info` lines in the eight
governed `katana/references/*.md` files today, by the line-counting rule below, are:
`event-vocabulary.md` 60 total / largest `###` sub-section 17; `hint-ladder.md` 53 / 33;
`resume-protocol.md` 43 / 15; `java-scaffold.md` 40 / no sub-sections; `md-section-contract.md`
35 / 16; `mode-selection.md` 32 / 24; `context-budget.md` 24 / 8; `review-rubric.md` 21 / 9. Three
of the eight already exceed the flat 40 that Phase 1 wrote down, and this phase grows two of them
further (`resume-protocol.md` to roughly 48 in plan 02-09, `review-rubric.md` to roughly 46 in
plan 02-05) and adds two more large ones (`quiz-authoring.md` at roughly 61 in plan 02-06,
`java-operation-costs.md` at roughly 25 in plan 02-05). 36-per-sub-section clears today's worst
sub-section (33) and every planned addition; 80-total clears today's worst file (60) and the
largest planned file (61).

D-R03 mandates per-file-class budgets; it does not mandate that the reference class stay at 40. A
flat 40 here would order a wave-1 executor to delete 20 non-blank lines from the file that
documents the 15 frozen event types and 13 from the file that documents the six hint rungs — load
bearing Phase 1 content that other files quote verbatim. The reference class is therefore budgeted
per `###` sub-section for exactly that reason: the bounded unit in a reference file is one rule-set
or one table, not the file, and a file-level cap on a reference that documents a frozen enum can
only be met by deleting the enum. A reference file with no `###` sub-sections is measured by the
total cap alone.

The textbook gets its own row too because its content is unbounded by design — one
`### <Problem Title>` sub-section accretes per problem lectured against that pattern, so a flat
40-line `Info` cap would force merges to start deleting earlier sub-sections at around ten
problems per pattern, which is the exact negation of `LECT-03`. The per-sub-section budget keeps
"short but complete" enforceable at the unit that is actually bounded (one problem's worth of
insight) without capping history.

`TL;DR` and `ELI5` are the load-bearing sections for recall (`PITFALLS.md` line 374), so they are
written last and with care rather than padded to fill space.

### The line-counting rule

A section's length is the count of **non-blank** lines strictly between its own `H2` heading line
and the next `H2` heading line or EOF; `###` headings, list items, table rows and fenced-code lines
all count; blank lines do not count and the `H2` heading line itself does not count. A `###`
sub-section is counted the same way, between its `H3` line and the next `H3`/`H2` or EOF. `Key
takeaways` is counted in **bullets** (lines whose first non-whitespace character is `-`, `*` or
`+`), not lines. This rule is implemented exactly, and only, by `bin/lib/markdown.cjs`; if the two
disagree, this file is the specification and the script is the bug.

### Applicability

The contract **governs** teaching and reference content — everything a human reads to learn
something:

- per-problem session notes (`knowledge/problems/*.md`)
- the per-pattern textbook (`knowledge/patterns/*.md`, Phase 2)
- every file under `katana/references/`
- the generated progress report (Phase 3)

The contract **exempts**, by name and with the reason:

- `katana/workflows/*.md` — XML-structured orchestrator instructions, not prose for a reader
- `.claude/skills/*/SKILL.md` and `.claude/agents/*.md` — frontmatter plus role blocks whose
  shape is fixed by Claude Code, not by Katana
- `katana/templates/*.md` — a template's own body IS a contract; `problem-note.md` carries the
  five sections as placeholders precisely because the file it *produces* is governed
- `katana/fixtures/**` — hand-written calibration inputs, not generated teaching prose
- `README.md`, `CLAUDE.md`, and anything under `.planning/` (a local-only, gitignored GSD
  planning directory) — repo documentation and planning artifacts

This exempt list is the validator's exclusion set, so `LECT-07` has an unambiguous target rather
than a judgement call; no file silently falls outside both the governed and exempt lists because
every file reaches a verdict by name, not by falling through a default.

### The machine validator (LECT-07)

`LECT-07` is shipped: `node bin/katana-tools.cjs validate-md <path>` returns the verdict for a
file already on disk, and `node bin/katana-tools.cjs validate-md --promote <scratch path> --to
<destination path>` installs the scratch file at the destination **only when `valid` is `true`**
— that is what makes "a file that violates it is rejected before it is written, not after"
literally true rather than a review convention. What remains template-enforced is section
*content* quality — whether the prose is actually good — which no script can judge.

The five section titles are quoted from `bin/lib/markdown.cjs`'s `SECTIONS` constant, written
once there and never restated in parallel wording here (the same convention `hint-ladder.md` uses
for `RUNGS`).

The validator emits one of these finding codes per violation:

| code | meaning |
|---|---|
| `MISSING_SECTION` | a required `H2` title has no matching heading in the file |
| `EXTRA_H2` | an `H2` heading whose title is not one of the five section titles |
| `SECTION_ORDER` | the five sections are present but not in `SECTIONS` order |
| `SECTION_SPELLING` | an `H2` title case-insensitively matches a section but is not byte-identical |
| `BUDGET` | a section (or a `###` sub-section, for `reference`/`pattern-textbook`) is over its file-class budget |
| `TAKEAWAY_COUNT` | `Key takeaways` bullet count is outside the file class's min/max |
| `SETEXT_H2` | a `---` under a line of text is read by CommonMark as a setext `H2` |
| `EMPTY_SECTION` | a section has zero non-blank lines |
| `FRONTMATTER_ENUM` | a `problem-note`'s `outcome` or `verdict` frontmatter value is not a member of the closed enum (`bin/lib/state.cjs`'s outcome types, `bin/lib/maven.cjs`'s `VERDICTS`) |
| `PERSONAL_PHRASING` | a `pattern-textbook` line attributes a mistake to "I"/"you" instead of a generalized trap |

The governed/exempt list above **is** the validator's exclusion set and is quoted by the script
rather than re-derived: an exempt path returns `{"governed": false, "valid": true, "findings":
[]}` without reading the file's content. A contract violation on a governed file is `valid: false`
with **exit code 0** — the verdict rides in the payload — and a non-zero exit is reserved for a
usage error such as a missing or out-of-tree path.

`---` under a line of text is a CommonMark setext `H2` and is therefore rejected (`SETEXT_H2`);
use `***` for a horizontal rule in a governed file.

## Key takeaways

- Exactly five `H2` headings, in this order, nothing else at `H2` — no sixth section, no renamed
  section, no section promoted or demoted a heading level.
- Budgets exist so "short but complete" has teeth: a section over budget is a section that needs
  editing, not a section that is simply thorough.
- `TL;DR` and `ELI5` carry the recall weight and deserve the most editing care, not the least.
- The governed/exempt split is explicit and by name, so no file silently falls outside both lists.
- `validate-md` ships as `LECT-07`'s machine check; what remains template-enforced is section
  *content* quality, which no script can judge.
- The budget is per file class, not flat — the reference class is per-`###`-sub-section because
  it documents frozen enums and rule-sets, and the pattern-textbook class has no total `Info` cap
  because its content is meant to accrete across problems, not be capped.

## TL;DR

Every governed markdown file gets exactly these five `H2` sections in order, each under its
file-class budget, with `TL;DR` and `ELI5` written last and tightest; workflows, skills, agents,
templates, fixtures, and the gitignored `.planning/` directory are exempt by name, and `node bin/katana-tools.cjs
validate-md` is the shipped machine check, with `--promote` rejecting an invalid file before it
is ever written to its destination.

## ELI5

It's like a recipe card that always has the same five boxes in the same order — what it is, how
it works, what to remember, the one-line summary, and the kid-friendly version — so you always
know where to look, no matter which recipe card you pick up.
