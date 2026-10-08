---
name: katana-session
description: "Run an adaptive DSA tutoring session on one Java problem: resolve it from the catalog, restate it with no hints, pick and announce the session mode, scaffold the Maven solution and an adversarial test, hint under an on-disk rung ceiling, run the test, grade it in a blind subagent, write the session note, and record every event. Resumes an in-progress problem automatically."
when_to_use: "User asks to practise, drill, grind or work a DSA problem; names a list and index like blind75 #1; names a problem or pattern; pastes a LeetCode URL or a problem statement; or asks to continue where they left off."
argument-hint: "[list #n | problem name or slug | pattern | URL | paste a statement | nothing to resume]"
disable-model-invocation: true
allowed-tools:
  - Read
  - Write
  - Edit
  - Glob
  - Grep
  - Bash
  - Task
  - TodoWrite
  - AskUserQuestion
---

<!--
Durable tool permissions live in .claude/settings.json (DUR-05), not here. The allowed-tools
list above is self-documentation only — grants like this one clear the moment the user sends
their next message, which is why the workflow's canonical invocation shape
(node bin/katana-tools.cjs ...) matters: it is what the command-prefix patterns in
settings.json actually match across a 30-plus-turn session.

hint-ladder.md is deliberately absent from <execution_context> below. The workflow reads it
with the Read tool at S6_HINT, every time it enters that step. Keeping it out of this skill's
context is what keeps a future katana-interview structurally hint-blind (ARCHITECTURE.md
Pattern 5) — the ladder is never in context by default, so it cannot be followed by reflex.
Do not "optimise" it back into the list below.
-->

<objective>
Run one problem, end to end, through the adaptive teaching loop: resolve it from the catalog,
restate it with no hints and no pattern label, propose and confirm a session mode, scaffold a
Maven solution and an adversarial test, hint under an on-disk rung ceiling, run the test, grade
it in a structurally blind subagent, write the session note, and commit the problem in one commit.

Context budget: ~20% orchestrator, 100% fresh per subagent.
</objective>

<execution_context>
@${CLAUDE_PROJECT_DIR}/katana/workflows/session.md
@${CLAUDE_PROJECT_DIR}/katana/references/mode-selection.md
@${CLAUDE_PROJECT_DIR}/katana/references/resume-protocol.md
</execution_context>

<context>
$ARGUMENTS
</context>

<process>
Execute `katana/workflows/session.md` end to end. Preserve every checkpoint and every user
override point named there. Read further references — including `hint-ladder.md`, which this
skill deliberately never `@`-loads — only when the workflow says to, at the step that needs it.
</process>
