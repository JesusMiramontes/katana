---
name: katana-followup
description: "Optional recruiter-style follow-up on a DSA problem you already solved: a moderate variation (e.g. solve it again without .sort, without a HashMap, in O(1) space) as a new method with its own tests, worked through the normal hint, verify and blind-review loop. Tracked as done or declined; never changes your results."
when_to_use: "User accepts the follow-up offered at the end of a session or review, or asks for a follow-up, a variation, an interviewer twist or a harder constraint on a problem they already solved."
argument-hint: "[problem | nothing for the most recent solve without a follow-up]"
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

followup.md runs session.md's own S5-S8 step bodies with a short list of deltas, so session.md
is loaded here too. hint-ladder.md stays out of <execution_context> for the same reason as in
katana-session: it is read at S6_HINT, every time.
-->

<objective>
Open a follow-up run on one solved problem, choose a moderate variation with the user, prepare its
own class and tests, and run the normal loop on it, recording that it was done without touching
mastery.
</objective>

<execution_context>
@${CLAUDE_PROJECT_DIR}/katana/workflows/followup.md
@${CLAUDE_PROJECT_DIR}/katana/workflows/session.md
@${CLAUDE_PROJECT_DIR}/katana/references/resume-protocol.md
</execution_context>

<context>
$ARGUMENTS
</context>

<process>
Execute `katana/workflows/followup.md` end to end. Where it says to run a `session.md` step, run
that step's body with followup.md's `<deltas>` applied, and never `session.md`'s `S0_INIT`.
</process>
