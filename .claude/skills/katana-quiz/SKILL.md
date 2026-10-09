---
name: katana-quiz
description: "Prove recall on a DSA pattern without starting a problem session: a short mixed quiz (approach, complexity, edge case) plus one free-recall question, scored and logged as a recall signal separate from solve performance."
when_to_use: "User asks to be quizzed, to test or prove recall on a pattern, or asks whether they still remember a pattern - and is not starting a problem."
argument-hint: "[pattern | problem | nothing]"
disable-model-invocation: true
allowed-tools:
  - Read
  - Bash
  - AskUserQuestion
---

<!--
Durable tool permissions live in .claude/settings.json (DUR-05), not here. The
tool list in the frontmatter above is self-documentation only — grants like this one
clear the moment the user sends their next message, which is why the
canonical node bin/katana-tools.cjs ... invocation shape matters: it is what
the command-prefix patterns in settings.json actually match.

Write is deliberately absent: this skill writes no file at all. Everything
durable goes through katana-tools (house rule 1).

katana/references/hint-ladder.md is deliberately absent from
<execution_context> below and must never be added. This entry point has no
hint ladder, and keeping the ladder out of context is the structural
guarantee (ARCHITECTURE.md Pattern 5), not an instruction.
katana/references/quiz-authoring.md is likewise absent, and is read with the
Read tool at Q3_ASK every time — do not "optimise" either back into the list.
-->

<objective>
Run the `/katana-quiz <pattern>` prove-recall entry point (D-02, `QUIZ-01`): prove recall on a
DSA pattern through a short mixed quiz plus one free-recall question, scored and recorded as a
signal separate from solve performance. It never starts, continues, or modifies a problem session
(house rule 4) — it only appends events.
</objective>

<execution_context>
@${CLAUDE_PROJECT_DIR}/katana/workflows/quiz.md
@${CLAUDE_PROJECT_DIR}/katana/references/context-budget.md
</execution_context>

<context>
$ARGUMENTS
</context>

<process>
Execute the prove-recall workflow loaded above, `katana/workflows/quiz.md`, end to end. The
workflow ends after `Q4_RECORD` and does not offer to start a problem.
</process>
