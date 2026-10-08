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
unbounded section defeats it:

| section | job | budget |
|---|---|---|
| What is? | one or two sentences naming the thing | at most 3 lines |
| Info | the substance: mechanism, invariant, complexity, worked reasoning | at most 40 lines |
| Key takeaways | the transferable triggers, as a bulleted list | 3 to 6 bullets |
| TL;DR | one paragraph a tired reader can act on | at most 4 lines |
| ELI5 | one plain-language analogy, no jargon | at most 4 lines |

`TL;DR` and `ELI5` are the load-bearing sections for recall (`PITFALLS.md` line 374), so they are
written last and with care rather than padded to fill space.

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
- `README.md`, `CLAUDE.md`, and anything under `.planning/` — repo documentation and planning
  artifacts

This exempt list is the validator's exclusion set, so `LECT-07` has an unambiguous target rather
than a judgement call.

### The machine validator is Phase 2

`LECT-07` is the machine-validated version of this contract and lands in **Phase 2**. Phase 1
enforces the contract by template plus the acceptance checks written into each plan — an honest
statement of the gap, so Phase 2 knows exactly what it is automating rather than guessing.

## Key takeaways

- Exactly five `H2` headings, in this order, nothing else at `H2` — no sixth section, no renamed
  section, no section promoted or demoted a heading level.
- Budgets exist so "short but complete" has teeth: a section over budget is a section that needs
  editing, not a section that is simply thorough.
- `TL;DR` and `ELI5` carry the recall weight and deserve the most editing care, not the least.
- The governed/exempt split is explicit and by name, so no file silently falls outside both lists.
- `LECT-07` automates this contract in Phase 2; Phase 1 enforces it by template and review.

## TL;DR

Every governed markdown file gets exactly these five `H2` sections in order, each under its
budget, with `TL;DR` and `ELI5` written last and tightest; workflows, skills, agents, templates,
and `.planning/` are exempt by name, and the machine check for all of this is `LECT-07` in
Phase 2.

## ELI5

It's like a recipe card that always has the same five boxes in the same order — what it is, how
it works, what to remember, the one-line summary, and the kid-friendly version — so you always
know where to look, no matter which recipe card you pick up.
