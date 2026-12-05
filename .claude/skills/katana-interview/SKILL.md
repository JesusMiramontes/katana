---
name: katana-interview
description: "Run a timed mock coding interview on one Java problem: Claude plays the interviewer in English, gives no hints, asks clarifying-question answers, follow-ups and an extension, runs the tests, has the code graded blind, scores communication against a fixed rubric, and records the result as an interview_scored event."
when_to_use: "User asks for a mock interview, a timed interview, interview practice, or to be interviewed on a problem - not for a guided tutoring session."
argument-hint: "[list #n | problem | nothing for the next unsolved blind75] [--minutes N] [--lang en|es]"
disable-model-invocation: true
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Task
  - AskUserQuestion
---

<!--
Durable tool permissions live in .claude/settings.json (DUR-05), not here.

INT-02: katana/references/hint-ladder.md is deliberately absent from <execution_context>
below and must never be added, and the workflow never reads it. Interview mode runs at hint
ceiling zero structurally: the ladder is never in this context, so it cannot leak by reflex.

This entry point never calls `session checkpoint` or `session archive`: it must not touch the
state of an unrelated in-progress tutoring session. It only scaffolds, tests, spawns the blind
reviewer, and appends events.
-->

<objective>
Run one mock coding interview end to end (INT-01..04): resolve a problem, present it as an
interviewer would, hold a hint-free timeboxed conversation with follow-ups, verify with
`mvn test`, grade the code blind with `katana-code-reviewer`, score communication against
`katana/references/interview-rubric.md`, record `interview_scored`, and debrief.
</objective>

<execution_context>
@${CLAUDE_PROJECT_DIR}/katana/workflows/interview.md
@${CLAUDE_PROJECT_DIR}/katana/references/interview-rubric.md
@${CLAUDE_PROJECT_DIR}/katana/references/context-budget.md
</execution_context>

<context>
$ARGUMENTS
</context>

<process>
Execute `katana/workflows/interview.md` end to end. It ends after `I7_DEBRIEF` and does not
offer to start a tutoring session.
</process>
