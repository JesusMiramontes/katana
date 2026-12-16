---
name: katana-review
description: "Re-solve a DSA problem you already completed: list solved problems with when, how it went and topic (sorted by age, grade or topic, or ask for a suggestion), put the old solution aside, solve it again from a fresh file through the normal session loop, then compare the new solution against the old one blind."
when_to_use: "User asks to review, revisit, redo or re-solve a problem they already solved, asks which solved problems to review, or wants to see their solved problems sorted by age, grade or topic."
argument-hint: "[age | grade | topic | pattern | problem | suggest]"
disable-model-invocation: true
allowed-tools:
  - Read
  - Write
  - Edit
  - Glob
  - Grep
  - Bash
  - AskUserQuestion
---

<!--
Durable tool permissions live in .claude/settings.json, not here (see katana-session's note).

This skill only picks the problem and opens the review run; the run itself is
katana/workflows/session.md, which reads `flow: review` from current.json. That is why
session.md and its references are loaded here too: the hand-off happens in the same context.
hint-ladder.md stays out of <execution_context> for the same reason as in katana-session.
-->

<objective>
List solved problems, let the user pick (or suggest one), open a review run, and execute the
normal teaching loop on a fresh file, ending with a blind old-vs-new comparison.
</objective>

<execution_context>
@${CLAUDE_PROJECT_DIR}/katana/workflows/review.md
@${CLAUDE_PROJECT_DIR}/katana/workflows/session.md
@${CLAUDE_PROJECT_DIR}/katana/references/mode-selection.md
@${CLAUDE_PROJECT_DIR}/katana/references/resume-protocol.md
</execution_context>

<context>
$ARGUMENTS
</context>

<process>
Execute `katana/workflows/review.md` end to end; at `R2_OPEN` it hands off to
`katana/workflows/session.md` at `S1_SELECT`. Preserve every checkpoint and override point named
in both files.
</process>
