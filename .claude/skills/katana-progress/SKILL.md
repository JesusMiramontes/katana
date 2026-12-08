---
name: katana-progress
description: "Ask where you stand on DSA patterns: a narrative mastery report in five ordinal bands with supporting evidence, never a percentage, never a numeric score. Backend-drill results never appear in this report."
when_to_use: "User asks where they stand, how they're doing, what their mastery level is, or asks for a progress report - and is not starting or continuing a problem."
argument-hint: "[nothing]"
disable-model-invocation: true
allowed-tools:
  - Read
  - Write
  - Bash
---

<!--
Durable tool permissions live in .claude/settings.json (DUR-05), not here. The
tool list in the frontmatter above is self-documentation only — grants like this
clear the moment the user sends their next message, which is why the canonical
node bin/katana-tools.cjs ... invocation shape matters: it is what the
command-prefix patterns in settings.json actually match.

Unlike katana-quiz, this skill DOES carry Write — it renders and promotes one
file (knowledge/progress.md) through validate-md --promote, consistent with
house rule 1's write-through model: katana-tools remains the only writer of
anything under state/, and a rendered report file outside state/ is this
skill's own, explicitly scoped output.

katana/references/hint-ladder.md is deliberately absent from execution_context
below and must never be added — this entry point has no hint ladder.
-->

<objective>
Run the `/katana-progress` entry point (MAST-11): read mastery bands per pattern, apply the
backend-pattern exclusion guard, and render a narrative progress report under the five-section
contract. Never starts, continues, or modifies a problem session (house rule 4) — it only reads
state and writes the report file.
</objective>

<execution_context>
@${CLAUDE_PROJECT_DIR}/katana/workflows/progress.md
@${CLAUDE_PROJECT_DIR}/katana/references/context-budget.md
</execution_context>

<context>
$ARGUMENTS
</context>

<process>
Execute the progress-report workflow loaded above, `katana/workflows/progress.md`, end to end.
The workflow ends after `P4_PROMOTE` and does not offer to start a problem.
</process>
