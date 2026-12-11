# Katana

[![test](https://github.com/JesusMiramontes/katana/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/JesusMiramontes/katana/actions/workflows/test.yml)
<!-- The badge stays blank while this repository is private: GitHub does not serve workflow
     badges for private repos to anonymous fetches. It fills in on the first public render. -->

LLM tutors leak answers when you push them, and they cannot verify that your code actually works.
Katana is the tutor that can't be talked into giving you the answer, and proves your code works.

Katana is a Claude Code skill pack that acts as an adaptive data-structures-and-algorithms
tutor, interviewer, and coach for Java. It drives practice sessions over the **Blind 75**,
scaffolds real Maven solution files you code in, and closes every problem with a lecture and
a recall quiz.

## How it stays honest

```mermaid
flowchart LR
  A[attempt] --> H[hint request] --> T[test] --> R[review] --> L[record]
  H --> G1["Hint gate<br/>can't skip to the answer"]
  T --> G2["Test verdict<br/>model can't declare it correct"]
  R --> G3["Blind reviewer<br/>coach doesn't grade itself"]
  L --> G4["Event log<br/>history survives compaction"]
  classDef step fill:#1f2937,stroke:#9ca3af,stroke-width:1px,color:#f9fafb
  classDef guardrail fill:#78350f,stroke:#fbbf24,stroke-width:2px,color:#fffbeb
  class A,H,T,R,L step
  class G1,G2,G3,G4 guardrail
```

| guardrail | what it prevents | file |
|---|---|---|
| hint gate | can't skip to the answer | [`bin/lib/hints.cjs`](bin/lib/hints.cjs) |
| test verdict | model can't declare it correct | [`bin/lib/maven.cjs`](bin/lib/maven.cjs) |
| blind reviewer | coach doesn't grade itself | [`.claude/agents/katana-code-reviewer.md`](.claude/agents/katana-code-reviewer.md) |
| event log | history survives compaction | [the event log section of the design doc](docs/DESIGN.md#event-log) |

## Compared with

| tool | what it is | runs your tests for the verdict | hint limit enforced outside the conversation | persists practice history | languages / lists |
|---|---|---|---|---|---|
| Algo Sensei | prompt-only Claude Code skill: a router plus five mode files | no — "Correctness verification" is model-judged; its own roadmap lists a test case generator as unchecked | no — a 5-level hint ladder held entirely in the conversation, no disk state, no evidence requirement | no — cross-session progress tracking is an unchecked roadmap item | Python, Java, C++, JS, Go |
| claude-with-leetcode | a solutions archive with a generated index, not an interactive tutor | no — automated execution verification is a future roadmap item | no — hints are a prompt instruction | which problems were solved, yes — committed to git and indexed; not mastery, hint depth, or recall | 11 languages |
| algotutor | a Go CLI/TUI that launches an agent in training mode over enrolled courses | partially — code runs as a pre-check, but the pass/fail verdict still comes from the agent, not the runner | no | no mastery/hint state, but ships real FSRS spaced repetition with a daily review TUI | Go only |
| Katana | Claude Code skill pack | yes — the verdict is the test runner's exit code plus the surefire report, with no code path from zero tests to PASS | yes — the hint ceiling is on disk and requires a test run or a solution-file edit before it will rise | yes — the append-only event log carries outcome, hint depth, and recall | Java only, Blind 75 only |

Where Katana loses: install friction (two repos, a JDK, Maven and Node), one language and one
list against five-to-eleven languages and full-catalog coverage, and no spaced-repetition review.

> Verified 2026-12-10 from each project's own README and repository metadata; star counts and
> activity as of that date.

## Two repos

Katana is split across two repositories. This repo — the one you are reading — is the **tool
only**: skills, agents, the deterministic CLI, the problem catalog, and the Maven templates
needed to materialise a practice workspace. A second, private repo holds everything personal:
your own solutions, your session notes, and your practice history. One clone of the private
repo restores everything; a problem's solution, note, and events land in the same commit
history. The public tool never records where the private repo lives — it is wired up through a
local, gitignored config file.

## Requirements

| Requirement | Version | Note |
|---|---|---|
| Claude Code | >= v2.1.196 | The skills use `${CLAUDE_PROJECT_DIR}`, introduced in that release |
| Node.js | >= 22 | 18 and 20 are end-of-life. CI tests on 22 and 24 |
| JDK | 25 | The default `java_target`; configurable in `.katana.local.json` |
| Maven | >= 3.9 | CI runs 3.10 |
| git | any recent version | Used for the private data repo |

## Setup

1. Clone this repo.
2. Run `/katana-setup` and follow its prompts. It checks the Java/Maven environment, creates
   your private data repo if you don't have one yet, and installs the pre-commit guard in both
   repos.
3. Start your first session: `/katana-session blind75 #1`.

## Commands

| command | what it does |
|---|---|
| `/katana-session blind75 #4` | guided tutoring on one problem: restatement, hint ladder, Maven scaffold, tests, blind code review, lecture, recall quiz |
| `/katana-interview [problem] [--minutes 45] [--lang en\|es]` | timed mock interview with no hints: clarifying questions, follow-ups and an extension, blind code review, communication scored against `katana/references/interview-rubric.md`, hiring signal |
| `/katana-quiz <pattern>` | prove recall on a DSA pattern without starting a problem |
| `/katana-backend [topic]` | senior Java backend drill (concurrency, Spring, JPA, Kafka/microservices, AWS, system design…) keyed to `catalog/backend/topics.json` |
| `/katana-progress` | narrative mastery report: bands per pattern, hint depth over time, next-problem recommendation — never a percentage |
| `/katana-setup` | environment doctor and private data repo bootstrap |

All 75 Blind 75 problems are addressable by index. A problem without a catalog record yet is
drafted by the catalog-builder agent the first time you ask for it, and written only after you
approve the draft.

## Roadmap

Grind 75 and NeetCode 150 are not yet available. The catalog's `lists` field already supports
multi-list membership, so only the membership files for each list are missing.

## Attribution

The Blind 75 list is credited to Yangshun Tay, sourced from the MIT-licensed
[`tech-interview-handbook`](https://github.com/yangshun/tech-interview-handbook) repository.
Katana stores list membership and index only — it never commits LeetCode's problem statements.
Full upstream MIT notices for the code and list data Katana builds on are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Development

The deterministic CLI (`bin/katana-tools.cjs`) has a test suite on Node's built-in runner, with
no dependencies. State tests run against a throwaway data repo in the OS temp directory:

```bash
node --test test/*.test.cjs
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for commit conventions and the permissions model — including why commit scopes in `git log` carry short planning IDs that resolve to planning artifacts kept out of this repository, and why that history is deliberately not rewritten.

## License

Katana is released under the [MIT License](LICENSE). Third-party notices for the
code and list data it builds on are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
