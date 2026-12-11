# Katana

Katana is a Claude Code skill pack that acts as an adaptive data-structures-and-algorithms
tutor, interviewer, and coach for Java. It drives practice sessions over the **Blind 75**,
scaffolds real Maven solution files you code in, and closes every problem with a lecture and
a recall quiz.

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
| Maven 3.9 or later | n/a | CI runs 3.10 |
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

See [CONTRIBUTING.md](CONTRIBUTING.md) for commit conventions and the permissions model.

## License

Katana is released under the [MIT License](LICENSE). Third-party notices for the
code and list data it builds on are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
