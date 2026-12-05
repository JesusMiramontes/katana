---
name: katana-backend
description: "Senior Java backend interview drill: a short quiz on Core Java, JVM, concurrency, Spring, security, JPA/databases, microservices/Kafka, AWS serverless, testing or system design, keyed to catalog/backend/topics.json, plus one spoken-style open question scored for content and delivery."
when_to_use: "User asks to practise Java, Spring, concurrency, microservices, Kafka, AWS or system design interview questions - not a coding problem."
argument-hint: "[topic | nothing to pick] [--lang en|es]"
disable-model-invocation: true
allowed-tools:
  - Read
  - Bash
  - AskUserQuestion
---

<!--
Writes no file. Everything durable goes through katana-tools (house rule 1). Never calls
`session checkpoint` or `session archive`, so it cannot disturb a problem session.
-->

<objective>
Run one backend-concepts drill on one topic: up to four multiple-choice questions keyed to the
topic's facts, one open interview question answered in prose and scored, immediate feedback,
and one `quiz_graded` event.
</objective>

<execution_context>
@${CLAUDE_PROJECT_DIR}/katana/workflows/backend.md
@${CLAUDE_PROJECT_DIR}/katana/references/context-budget.md
</execution_context>

<context>
$ARGUMENTS
</context>

<process>
Execute `katana/workflows/backend.md` end to end. It ends after `B4_RECORD`.
</process>
