# Katana

[![test](https://github.com/JesusMiramontes/katana/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/JesusMiramontes/katana/actions/workflows/test.yml)
<!-- The badge stays blank while this repository is private: GitHub does not serve workflow
     badges for private repos to anonymous fetches. It fills in on the first public render. -->

LLM tutors leak answers when you push them, and they cannot verify that your code actually works.
Katana is the tutor that can't be talked into giving you the answer, and proves your code works.

Katana is a Claude Code skill pack that acts as an adaptive data-structures-and-algorithms
tutor, interviewer, and coach for Java. It drives practice sessions over the **Blind 75**,
scaffolds real Maven solution files you code in, and closes every problem with a lecture, a
recall quiz, and an optional recruiter-style follow-up. Problems you have already solved can be
re-solved from a fresh file and compared against your earlier solution, blind.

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

Measured, not asserted: see [`docs/EVALS.md`](docs/EVALS.md).

## Demo

One real session, recorded live and excerpted below rather than as a GIF: the owner picks up
Two Sum, asks for a hint twice in a row before writing anything, gets the test runner's verdict
instead of the model's say-so, and a blind reviewer checks the solution without having seen any
of the hint exchange. It was recorded before review mode and the follow-up offer landed, so
neither appears in it.

**The problem is restated from the catalog, not pasted from LeetCode:**

```
Two Sum (easy) - blind75 #1
Given an integer array and a target value, return the indices of the two elements that add up
to the target. Exactly one such pair exists, and a single element may not be used twice.

Signature you are implementing:
int[] twoSum(int[] nums, int target)

Constraints:
- array length between 2 and 10,000
- each value between -1e9 and 1e9
- exactly one valid answer exists
Exact original wording: https://leetcode.com/problems/two-sum/
```

**The hint ladder opens on the weakest rung, not the answer:**

```
Rung 1 — a leading question that redirects attention and names nothing.
You haven't started writing yet. So: for each number in the array, what information about the
numbers you've already passed would tell you instantly whether the current number completes a
valid pair?
```

**The hint gate refuses the repeated ask — this is the behaviour none of the comparable tools
have:**

```
Gate says no — no evidence of an attempt yet (the solution file hasn't changed since the rung
was granted, and no test has run). I'll relay that as coaching rather than argue with it: you'll
need to actually write something into TwoSum.java (even a partial attempt) or run the test once,
and then ask again — that's what lets the rung advance. This is your second hint-ask with no
visible progress — one more and I'll advance anyway, since stonewalling isn't teaching either.
Try sketching even a rough attempt first.
```

**The verdict comes from the test runner, not the model — a first attempt genuinely fails, and
the later pass is the runner's result, not a claim:**

```
Mechanical result, before any assessment:
Verdict: FAIL — 6 tests, 1 failure, 0 errors, 0 skipped
First failure: edge_4_the_answer_uses_the_last_element — array contents differ at index [0],
expected 2 but was 0

So the implementation runs now (no more UnsupportedOperationException), but it's returning the
wrong indices on at least one case — specifically the one where the valid pair is the last
element paired with something earlier.

[... the test data itself turns out to be flawed; it is fixed, not the solution ...]

Test result: PASS — 6 tests, 0 failures, 0 errors, 0 skipped. The user's earlier hint-rung-2
request is now moot since the code (brute force) actually passes — the test bug was the real
issue, not their code.
```

**Blind review arrives without seeing the hint transcript — it re-derives the complexity
independently and checks it against the catalog:**

```
Now spawning the blind code reviewer with paths only.

The code reviewer is running in the background — it'll compare your solution against the
catalog record and test result blind to our conversation. I'll report its verdict once it
finishes.

The review's back — PASS, all 6 tests passing, inputs traced first as required.
Complexity: the reviewer independently derived O(n²) time, O(1) space — same as what I sealed
at S7_VERIFY (no disagreement to flag here).

Dimension lines:
- Correctness: 5 — all 6 tests pass, every required edge case covered, no defect to cite.
- Complexity: 4 — dominating operation correctly named (TwoSum.java:14-16), but the class is
  one worse than the catalog's optimal O(n) — this is the catalog's own listed
  common_wrong_approaches entry (nested loops, correct but not optimal).
- Idiomatic Java: 4 — one citation: return null; at TwoSum.java:21 for the unreachable
  no-pair-found branch isn't idiomatic; a real implementation would throw something like
  IllegalArgumentException instead. Doesn't affect correctness since the problem guarantees
  exactly one answer exists.
```

**The recall quiz is graded against what was actually said, not what the owner hoped for:**

```
Already handled that — moving to the lecture step. First, settling the drill from earlier: the
correct answer was Arrays & Hashing (you answered Two Pointers, which was incorrect) — this is
the pattern that solves Two Sum optimally via the single-pass hash map we just discussed, not
two pointers (which loses index info once you sort).
```

## Compared with

| tool | what it is | runs your tests for the verdict | hint limit enforced outside the conversation | persists practice history | languages / lists |
|---|---|---|---|---|---|
| Algo Sensei | prompt-only Claude Code skill: a router plus five mode files | no — "Correctness verification" is model-judged; its own roadmap lists a test case generator as unchecked | no — a 5-level hint ladder held entirely in the conversation, no disk state, no evidence requirement | no — cross-session progress tracking is an unchecked roadmap item | Python, Java, C++, JS, Go |
| claude-with-leetcode | a solutions archive with a generated index, not an interactive tutor | no — automated execution verification is a future roadmap item | no — hints are a prompt instruction | which problems were solved, yes — committed to git and indexed; not mastery, hint depth, or recall | 11 languages |
| algotutor | a Go CLI/TUI that launches an agent in training mode over enrolled courses | partially — code runs as a pre-check, but the pass/fail verdict still comes from the agent, not the runner | no | no mastery/hint state, but ships real FSRS spaced repetition with a daily review TUI | Go only |
| Katana | Claude Code skill pack | yes — the verdict is the test runner's exit code plus the surefire report, with no code path from zero tests to PASS | yes — the hint ceiling is on disk and requires a test run or a solution-file edit before it will rise | yes — the append-only event log carries outcome, hint depth, and recall | Java only, Blind 75 only |

Where Katana loses: install friction (two repos, a JDK, Maven and Node), one language and one
list against five-to-eleven languages and full-catalog coverage, and no spaced-repetition
scheduler — `/katana-review` suggests a re-solve from age and grade, but there is no interval
algorithm behind it.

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

   > **Warning:** `.katana-data/` is your practice history — solutions, notes and the event log. It is
   > gitignored and has no remote, so `git clean -fdx` or deleting this clone erases it permanently,
   > with no backup. Before doing anything destructive, move it somewhere safe:
   > `node bin/katana-tools.cjs record migrate ~/path/to/your-private-practice-repo`.

3. Start your first session: `/katana-session blind75 #1`.

The repo's `.claude/settings.json` turns Claude Code's prompt suggestions off, because the grey
next-message suggestion can pre-fill the answer to a question the tutor just asked. If you set
`CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION` in your environment, it overrides that setting.

## Commands

| command | what it does |
|---|---|
| `/katana-session blind75 #4` | guided tutoring on one problem: restatement, hint ladder, Maven scaffold, tests, blind code review, lecture, recall quiz |
| `/katana-interview [problem] [--minutes 45] [--lang en\|es]` | timed mock interview with no hints: clarifying questions, follow-ups and an extension, blind code review, communication scored against `katana/references/interview-rubric.md`, hiring signal |
| `/katana-review [age\|grade\|topic\|pattern\|problem\|suggest]` | re-solve a problem you already solved: the old solution is put aside, you solve it again from a fresh file through the normal loop, then a blind old-vs-new comparison |
| `/katana-followup [problem]` | optional recruiter-style variation on a solved problem ("without `.sort`", "O(1) extra space"), solved as a new method with its own tests; tracked, never counted in your results |
| `/katana-quiz <pattern>` | prove recall on a DSA pattern without starting a problem |
| `/katana-backend [topic]` | senior Java backend drill (concurrency, Spring, JPA, Kafka/microservices, AWS, system design…) keyed to `catalog/backend/topics.json` |
| `/katana-progress` | narrative mastery report: bands per pattern, hint depth over time, next-problem recommendation — never a percentage |
| `/katana-setup` | environment doctor and private data repo bootstrap |

All 75 Blind 75 problems are addressable by index. A problem without a catalog record yet is
drafted by the catalog-builder agent the first time you ask for it, and written only after you
approve the draft.

## Reviewing and follow-ups

`/katana-review` lists what you have already solved — when, how it went, which pattern — sorted
by age, grade or topic and filterable to one pattern; `suggest` picks one for you and says why.
Picking one moves your earlier solution into `practice/archive/` as a `.java.txt` — never
deleted, never compiled again — and puts a fresh stub in its place. The existing tests are
reused, so the re-solve is verified exactly like the first one, and the attempt counts toward
mastery like any other. After the lecture and recall quiz, both solutions go to a separate agent
as `A` and `B` in a random order with comments stripped: it is asked which is better and never
told which is older. If your earlier one wins you can bring it back, and that is a swap too —
today's file is archived first.

Every session and every review that you finish offers one optional follow-up: a moderate
variation worded as a constraint, never as the technique that solves it. It gets its own
`<Class>Followup<Id>` class and tests, runs through the same hint gate, test verdict and blind
review, and is recorded as done or declined — but it never moves a mastery band or touches a
problem's history.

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
