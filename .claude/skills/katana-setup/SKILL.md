---
name: katana-setup
description: "Check and repair the Katana practice environment: the target JDK, which JDK Maven forks on, the Maven offline cache, the private data repo wiring, and the pre-commit statement guard."
when_to_use: "User asks to set up, check, repair or diagnose Katana, or a session reports a blocker finding."
argument-hint: "[--fix]"
disable-model-invocation: true
allowed-tools:
  - Read
  - Write
  - Bash
  - AskUserQuestion
---

<!--
Durable tool permissions live in .claude/settings.json (DUR-05), not here. The
allowed-tools list above is self-documentation only — grants like this one
clear the moment the user sends their next message, which is why setup.md's
canonical invocation shape (node bin/katana-tools.cjs ...) matters: it is what
the command-prefix patterns in settings.json actually match.
-->

<objective>
Check and repair the Katana practice environment end to end: the target JDK,
which JDK Maven forks on, the Maven offline cache, the private data-repo
wiring, and the PRES-03 pre-commit statement guard (SET-01).

`disable-model-invocation: true` because setup installs git hooks, can
create a repository, and can rewrite a POM — side effects that must not
start from an inferred intent.
</objective>

<execution_context>
@${CLAUDE_PROJECT_DIR}/katana/workflows/setup.md
@${CLAUDE_PROJECT_DIR}/katana/references/context-budget.md
</execution_context>

<context>
$ARGUMENTS
</context>

<process>
Execute the setup workflow from @${CLAUDE_PROJECT_DIR}/katana/workflows/setup.md end to end.
Report every finding with its final state. Never mutate the environment,
the data repo, or a git hook without asking first.
</process>
