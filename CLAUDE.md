<!-- GSD:project-start source:PROJECT.md -->
## Project

**Katana**

A Claude Code skill pack that acts as an adaptive data-structures-and-algorithms tutor, interviewer, and coach for Java. It drives practice sessions over curated problem lists (grind75, blind75, neetcode150, or any named problem), scaffolds real Maven solution files the user codes in, and closes every problem with a lecture, a recall quiz, and Anki cards. Built for the owner of this repo — a single local user preparing for technical interviews while genuinely learning the material.

The tutor is Claude Code itself, not a programmatic grader. Correctness judgement, hinting, quiz authoring, lecture writing, and interview follow-ups are all done by AI agents. The only mechanical verification is off-the-shelf `mvn test` / compilation — no hand-built problem checker is to be written.

**Core Value:** For any problem the user attempts, the session must end with the user genuinely understanding the underlying pattern — evidenced by a written lecture, a passed recall quiz, and Anki cards that keep it alive.

### Constraints

- **Tech stack**: Claude Code skills/agents as the runtime; Java + Maven + JUnit for the practice workspace — user's explicit choice on both
- **Tech stack**: No programmatic problem checker — user explicitly rejected building one
- **Dependencies**: AnkiConnect addon + running Anki app required for live card push
- **Compatibility**: Java only; all generated solutions and tests are Java
- **Content**: Every generated md must use the `What is? / Info / Key takeaways / TL;DR / ELI5` section contract, short but complete — user's explicit formatting requirement
- **Legal**: No verbatim LeetCode problem text committed to the repo
- **Scale**: Single local user, local filesystem state, no server
<!-- GSD:project-end -->

<!-- GSD:stack-start source:research/STACK.md -->
## Technology Stack

## Headline Decisions
| # | Decision | Confidence |
|---|---|---|
| 1 | Author everything as **project-scoped Skills** in `.claude/skills/<name>/SKILL.md`. Do **not** use `.claude/commands/*.md`. | HIGH |
| 2 | The interactive teaching loop runs **in the main conversation**. Never `context: fork`, never a subagent — `AskUserQuestion` does not work in subagents. | HIGH |
| 3 | **No plugin.** Official docs say skills/agents/hooks work standalone; a plugin is for packaging+distribution. | HIGH |
| 4 | AnkiConnect over **`curl` to `http://127.0.0.1:8765`**, `"version": 6`. No Python runtime. | HIGH |
| 5 | **Java 21 LTS** release target (`maven.compiler.release=21`), Maven 3.9.x, **JUnit 6.1.3** via `junit-bom`, **surefire 3.6.0**. | HIGH |
| 6 | Catalog is **hand-authored JSON**, generated once from MIT-licensed lists + LeetCode GraphQL *metadata only*. | MEDIUM |
| 7 | State = **append-only JSONL event log + derived JSON snapshot**. Not YAML, not markdown frontmatter. | HIGH |
## 1. Claude Code Extension Mechanics (the deliverable)
### 1.1 Use Skills, not command files
### 1.2 Exact SKILL.md frontmatter schema (verified, current)
| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | No | Name shown in the `/` menu. Defaults to the directory name. |
| `description` | string | Recommended | `description` + `when_to_use` combined are **truncated at 1,536 characters** in skill listings. Put the key use case first. |
| `when_to_use` | string | No | Appended to `description`; counts toward the same 1,536-char cap. |
| `disable-model-invocation` | boolean | No | `true` stops Claude auto-invoking. Default `false`. |
| `user-invocable` | boolean | No | `false` = background knowledge only, no `/` entry. Default `true`. |
| `allowed-tools` | string \| list | No | Space/comma-separated or YAML list. Pre-approves tools. "Grant clears when you send next message." |
| `disallowed-tools` | string \| list | No | Removes tools from the pool while the skill is active. |
| `context` | string | No | Only value: `fork` — isolated forked subagent context, **sees no conversation history**. |
| `agent` | string | No | Agent type used with `context: fork`. `Explore`, `Plan`, `general-purpose`, or a custom agent name. |
| `background` | boolean | No | With `context: fork`: run in background (default `true`) or wait. Requires v2.1.218+. |
| `model` | string | No | Model name or `inherit`. Current turn only. |
| `effort` | string | No | `low` \| `medium` \| `high` \| `xhigh` \| `max`. |
| `shell` | string | No | `bash` (default) \| `powershell`. |
| `argument-hint` | string | No | Autocomplete hint, e.g. `[issue-number]` or `[filename] [format]`. |
| `arguments` | string \| list | No | **Named positional arguments** for `$name` substitution. Names map to positions in order. |
| `paths` | string \| list | No | Glob patterns limiting when the skill activates. |
| `hooks` | YAML map | No | Hooks registered while the skill is invoked. |
| `metadata` | YAML map | No | Free-form; Claude Code does not act on it. |
| `license` | string | No | Agent Skills spec field. |
| `compatibility` | string | No | Max 500 chars. Agent Skills spec field. |
### 1.3 Argument passing — `/practice grind75 12`
| Placeholder | Meaning |
|---|---|
| `$ARGUMENTS` | All arguments |
| `$ARGUMENTS[N]` | 0-based index |
| `$N` | Shorthand (`$0`, `$1`, …) |
| `$name` | Named argument declared in the `arguments` field |
| `${CLAUDE_SESSION_ID}` | Session ID |
| `${CLAUDE_EFFORT}` | Effort level |
| `${CLAUDE_SKILL_DIR}` | Directory holding this `SKILL.md` |
| `${CLAUDE_PROJECT_DIR}` | Project root (v2.1.196+) |
| `${CLAUDE_PLUGIN_ROOT}` / `${CLAUDE_PLUGIN_DATA}` | Plugin skills only |
- `disable-model-invocation: true` is **important**. Docs recommend it for "workflows with side effects" (`/deploy`, `/commit`). A tutoring session writes Maven files, mutates mastery state, and pushes Anki cards — you do not want Claude spontaneously starting one because the user mentioned graphs.
- `AskUserQuestion` must be listed in `allowed-tools` only if you also restrict tools; it is available by default. Listing it is harmless and self-documenting.
- `allowed-tools` grants **clear when the user sends the next message**. A multi-turn tutoring session will therefore re-prompt for `mvn` and `curl` on later turns. Fix that durably with `permissions.allow` in `.claude/settings.json`, not with `allowed-tools`. **This is a real gotcha for a long interactive session.**
### 1.4 Progressive disclosure / bundled reference files
- `SKILL.md` carries only what is needed **every** session. Reference files are loaded by path on demand — "The full text of a skill or agent loads only when it's used" (plugins doc), and the same economics apply to reference files you `Read` conditionally.
- Always address reference files as `${CLAUDE_SKILL_DIR}/reference/<file>.md` so the skill is relocatable.
- Shared knowledge (the md section contract, the catalog schema) belongs in **one** skill with `user-invocable: false`, referenced by path from the others — not duplicated.
### 1.5 Subagents — exact frontmatter, and the hard limit that shapes the architecture
| Field | Required | Notes |
|---|---|---|
| `name` | **Yes** | Max 256 chars. Cannot start with `-` or contain `:`. Filename need not match. |
| `description` | **Yes** | When Claude should delegate. |
| `tools` | No | Comma-separated, e.g. `Read, Grep, Bash`. Inherits all tools if omitted. |
| `disallowedTools` | No | **camelCase** — note the inconsistency with skills' `disallowed-tools`. |
| `model` | No | `sonnet` \| `opus` \| `haiku` \| `fable` \| full model ID \| `inherit` |
| `permissionMode` | No | `default` \| `acceptEdits` \| `auto` \| `dontAsk` \| `bypassPermissions` \| `plan` \| `manual` |
| `maxTurns` | No | Turn cap. |
| `skills` | No | Skills to preload into the subagent's context. |
| `mcpServers`, `hooks`, `memory`, `background`, `omitClaudeMd`, `effort`, `isolation`, `color`, `initialPrompt`, `experimental` | No | `memory`: `user`\|`project`\|`local`. `isolation: worktree`. |
| Work | Where | Why |
|---|---|---|
| Hint ladder, all quizzing, mock interview, mode announcement/override | **Main conversation** (skill, no `context: fork`) | Needs `AskUserQuestion` + conversational memory |
| Code review beyond what tests catch | **Subagent** `code-reviewer` | Verbose output, read-only, returns a summary. Textbook subagent case. |
| Lecture drafting into per-problem note + per-pattern textbook | **Subagent** `lecture-writer` | Long generation that would bloat main context; returns "wrote X, Y" |
| Catalog lookup / problem selection from mastery model | **Inline** | Small, cheap, feeds the next interactive turn; subagent latency not worth it |
| `mvn test` run + failure triage | **Inline** with `Bash` | Output is already bounded; results drive the very next question to the user |
### 1.6 Plugin? No.
- "An enabled plugin is part of **every** session, not only the sessions where you use it." Names and descriptions of every invocable skill/agent sit in context on every turn, in every unrelated project.
- Extra indirection: manifest, versioning, `--plugin-dir` or a marketplace, install scope decisions.
### 1.7 Hooks — narrow, specific uses only
| Event | Hook | Purpose |
|---|---|---|
| `SessionStart` | `command` | Emit `hookSpecificOutput.additionalContext` with a 5-line mastery summary (weakest patterns, due re-attempts) so the tutor is oriented without reading state files. Also sets `sessionTitle`. |
| `PostToolUse` matching `Write`/`Edit` | `command` | If the written path is under `state/`, validate it parses as JSON/JSONL; exit `2` to surface corruption **immediately**, while the agent can still fix it. This is the real safety net. |
| `Stop` | — | Not needed. Mastery state should be written at explicit checkpoints *inside* the skill (after hint-ladder resolution, after test pass, after quiz), which is durable even if the session is killed. |
| `SessionEnd` | `command` (cosmetic only) | At most, a sub-second "session ended, N problems touched" log line. |
### 1.8 AskUserQuestion — hard limits
| Property | Limit |
|---|---|
| Questions per call | **1–4** |
| Options per question | **2–4** |
| `header` | **max 12 characters** |
| `multiSelect` | boolean; `true` allows multiple labels |
| Option fields | `label`, `description` (+ `preview` in TS SDK only) |
| Availability in subagents | **None** (see 1.5) |
| Free text | Users answer via an `Other` row / notes field; Claude Code relays it "with neutral wording" |
| Timeout | Questions stay open indefinitely by default. User-level `askUserQuestionTimeout` setting accepts `60s`, `5m`, `10m`. |
| Permission required | No |
- A 4-option MCQ is the **maximum**. The "plausible trap options" requirement for complexity questions fits exactly: 1 correct + 3 distractors. There is no room for 5.
- `header` at 12 chars forces terse labels: `Complexity`, `Edge case`, `Approach`, `Recall`, `Mode` all fit. `Time complexity` (15) and `Pattern choice` (14) do **not**.
- You can batch up to 4 questions in **one** call — use this for the post-lecture recall quiz (4 questions, one dialog) rather than 4 sequential round-trips.
- Do not design a free-text answer flow on `AskUserQuestion`. For "explain your approach in your own words", just ask in plain prose and read the user's reply.
- The 2–4 option floor means a yes/no confirmation is legal (`Yes`/`No`), but prose is usually better for the tutor's voice.
## 2. AnkiConnect
### 2.1 Setup facts
| Item | Value |
|---|---|
| Add-on install code | `2055492159` (Tools → Add-ons → Get Add-ons…) |
| Endpoint | `http://127.0.0.1:8765` — HTTP POST, body is JSON |
| Anki compatibility | "latest stable (2.1.x) releases"; 2.0.x unsupported |
| API version to send | **`6`** (omitting `version` defaults to **4**, which returns only `result` with **no `error` field** — never omit it) |
| Health check | Browse to `localhost:8765`; shows the text `Anki-Connect` |
| `webBindAddress` | Defaults to `127.0.0.1`. Change only to expose on a network. **Leave it alone** — single local user. Changing requires an Anki restart. |
| `webCorsOriginList` | Trusted origins for browser callers; `localhost` is trusted by default. **Irrelevant to `curl`**, which sends no `Origin` header. Non-issue for this project. |
| `apiKey` | Authentication is **disabled by default**. If set, every request must include a top-level `"key"`. Leave unset. |
| macOS App Nap | **Required fix.** Anki suspends in the background and AnkiConnect stops responding. Run the three `defaults write` commands below once, then restart Anki. |
### 2.2 Request/response envelope (verbatim shape)
# ac <action> <params-json>  ->  prints .result, exits 1 with message on .error
### 2.3 Actions needed, with exact params
| Action | `params` | Returns | Use in this project |
|---|---|---|---|
| `requestPermission` | — | `{permission, requireApiKey, version}` | Session preflight |
| `version` | — | `6` | Cheap liveness probe |
| `deckNames` | — | `["Default", …]` | Discover existing decks |
| `createDeck` | `{"deck":"DSA::Patterns::Sliding Window"}` | deck id | Idempotent — "Will not overwrite a deck that exists with the same name." Safe to call unconditionally. `::` is the subdeck separator. |
| `modelNames` | — | `["Basic", …]` | Verify the note type exists before building notes |
| `modelFieldNames` | `{"modelName":"Basic"}` | `["Front","Back"]` | **Verify field names before `addNotes`** — a wrong field name is a silent/hard failure |
| `canAddNotesWithErrorDetail` | `{"notes":[…]}` | `[{canAdd, error?}]` | **Preferred preflight.** Per-note `canAdd` + a reason string, e.g. `"cannot create note because it is a duplicate"` |
| `canAddNotes` | `{"notes":[…]}` | `[true,false,…]` | Booleans only, no reason. Use `…WithErrorDetail` instead. |
| `addNotes` | `{"notes":[…]}` | array of note ids | Batch create. **See the failure mode below.** |
| `findNotes` | `{"query":"deck:current"}` | `[noteId,…]` | Anki search syntax (<https://docs.ankiweb.net/searching.html>) |
| `notesInfo` | `{"notes":[id,…]}` **or** `{"query":"…"}` | `[{noteId, profile, modelName, tags, fields:{F:{value,order}}, mod, cards}]` | Read back existing cards for true dedup. The query form avoids a `findNotes` round trip. |
| `addTags` | `{"notes":[…],"tags":"…"}` | — | Retag existing cards when a pattern is reclassified |
| `updateNoteFields` / `updateNote` | `{"note":{"id":…,"fields":{…}}}` | — | Improve an existing card instead of making a near-duplicate. `updateNote` = fields + tags. |
| `apiReflect` | `{"scopes":["actions"],"actions":[…]}` | supported actions | Feature-detect on an older add-on install |
### 2.4 Duplicate detection — the part that will bite you
| Field | Values | Meaning (verbatim-derived) |
|---|---|---|
| `options.allowDuplicate` | `true` / `false` | "can be set to true to enable adding duplicate cards. Normally duplicate cards can not be added and trigger exception." |
| `options.duplicateScope` | `"deck"` / anything else | `"deck"` checks the target deck only; **any other value checks the entire collection** |
| `options.duplicateScopeOptions.deckName` | string / `null` | Which deck to check. `null`/undefined → the target deck. |
| `options.duplicateScopeOptions.checkChildren` | boolean | Check child decks. Default `false`. |
| `options.duplicateScopeOptions.checkAllModels` | boolean | Check across all note types. Default `false`. |
### 2.5 Tag and deck structure (recommendation)
- Decks: `DSA::Patterns::<Pattern Name>` — Anki's own SRS then operates per pattern, and deck options can differ per pattern. One flat `DSA` deck makes the progress view useless.
- Tags: `pattern::<slug>`, `problem::<slug>`, `list::grind75`, `difficulty::medium`, `kind::complexity|invariant|edge-case|api`. Tags are what you query on; decks are what you review in.
- Note type: start with built-in `Basic`. Do **not** create a custom note type in v1 — `createModel` adds a failure surface and migration burden for zero teaching benefit. Revisit only if you need a third field (e.g. a code snippet with syntax styling).
### 2.6 No Python
## 3. Java Practice Workspace
### 3.1 Local environment reality (measured on this machine, today)
### 3.2 Version recommendation
| Technology | Version | Why |
|---|---|---|
| Java release target | **21** (`maven.compiler.release=21`) | LTS; **already installed**; JUnit 6 needs 17+. Java 25 is the current latest LTS (Sept 2025, Premier support to ≥2030) and would be the answer on a clean machine — but it isn't installed here, and nothing in a DSA practice repo needs a Java 22–25 feature. Zero-friction beats current-by-a-version. |
| Build tool | **Maven 3.9.16** | User's explicit constraint and prior-repo shape; already installed. See 3.4 for why Maven actually wins here on merit too. |
| `maven-compiler-plugin` | **3.16.0** | Latest *stable*. `4.0.0-beta-5` is the newest artifact in Central but is a **beta** — do not use. |
| `maven-surefire-plugin` | **3.6.0** | Latest stable (verified in `maven-metadata.xml`). Since 3.6.0 Surefire runs all JUnit tests via the JUnit Platform. |
| JUnit | **6.1.3** via `org.junit:junit-bom` | Verified latest release. Official user guide: "JUnit requires Java 17 (or higher) at runtime." |
| `spotless-maven-plugin` | **3.10.3** | Latest (note: Central's stale Solr index reports 2.44.5 — the `maven-metadata.xml` is authoritative). Matches the prior repo's habit. |
| AssertJ | **3.27.7** *(optional)* | Only if fluent assertions are wanted. `4.0.0-M1` is a milestone — avoid. Default recommendation: **skip it**, plain `org.junit.jupiter.api.Assertions` keeps generated test stubs minimal and unambiguous for the agent to author. |
### 3.3 Prescribed `pom.xml` core
### 3.4 Maven vs Gradle for this repo
- `mvn -Dtest=ClassName test` is a **stable, documented, single-flag** way to run one class. Gradle's equivalent (`gradle test --tests`) depends on the test task configuration and Gradle's daemon/configuration-cache state.
- Maven's output is boring and positionally stable, so an agent can parse it. Gradle's console output is dynamic (progress bars, ANSI rewrites) and needs `--console=plain` to be legible.
- `target/surefire-reports/*.txt` is a guaranteed, stably-located per-class text artifact. There is no equally simple Gradle counterpart.
- No daemon, no build-cache staleness to reason about when the user has been editing in their IDE simultaneously.
### 3.5 Running one test class fast, with agent-parseable output
| Flag | Why |
|---|---|
| `-q` | Quiet: suppresses INFO. Only WARN/ERROR reach stdout. Compile errors and test failures still surface. |
| `-o` | **Offline.** Skips all remote repo checks. This is the single biggest latency win on a repeat run, and a practice repo's deps never change mid-session. Drop it on the first build or after a dependency edit. |
| `-B` | Batch mode: no ANSI, no download progress spam, deterministic line output. |
| `-Dtest=TwoSumTest` | Documented single-class selector. Comma-separates (`A,B`), wildcards (`TestCi*le`), excludes (`!Unstable*`), `%regex[…]`. |
| `-Dsurefire.failIfNoSpecifiedTests=false` | **Verified:** `failIfNoSpecifiedTests` defaults to **`true`**, so a typo'd class name fails the build with a confusing error. Setting it `false` while scaffolding lets "no such test yet" be distinguishable from "test failed". |
| `test` (not `verify`/`install`) | Stops after the test phase. Skips packaging and install entirely. |
| Property | Default | Note |
|---|---|---|
| `surefire.printSummary` | `true` | `false` prints only erroring cases |
| `surefire.useFile` | `true` | `false` sends reports to console instead of files — **do not set**, you want the files |
| `surefire.reportFormat` | `brief` | `plain` for more verbose `.txt` |
| `maven.test.redirectTestOutputToFile` | `false` | `true` routes `System.out` from tests into `reportsDirectory/<test>-output.txt`. Useful: keeps a debugging `println` out of the agent's stdout window. |
| `trimStackTrace` | `false` | Already full traces by default. Good. |
| `failIfNoTests` | `false` | Different from `failIfNoSpecifiedTests`. Leave it. |
### 3.6 JAVA_HOME pitfall — flag this for the roadmap
- tests execute on the JVM Maven forks (JDK 26 by default), not JDK 21;
- any guidance the tutor gives about available APIs could silently mismatch.
### 3.7 Source layout
## 4. Problem Catalog Data
### 4.1 Verdict: hand-author/generate it. There is no drop-in licensed dataset for all three lists.
| Source | Covers | License | Verdict |
|---|---|---|---|
| [`yangshun/tech-interview-handbook`](https://github.com/yangshun/tech-interview-handbook) → `apps/website/contents/best-practice-questions.md` | **Blind 75** (by its original author), as markdown tables of Title \| Difficulty \| LeetCode URL, grouped into weeks/topics | **MIT** (verified: `LICENSE`, "Copyright (c) 2017-Present Yangshun Tay") | **USE THIS.** Best licensed seed available. The topic grouping is itself useful pattern-tag signal. |
| Grind 75 question data | grind75 | **Not in the MIT repo.** The repo only has `apps/website/functions/grind75/[[catchall]].js`, a proxy — the list lives in the separate grind75 app. | Hand-author. The grind75 ordering is also user-customizable by time/difficulty, so there is no single canonical "#12" to copy anyway — **define your own stable ordering and document it.** |
| NeetCode 150 | neetcode150 | neetcode.io is proprietary; no official open data file found. Community mirrors (`envico801/Neetcode-150-and-Blind-75`, `th-blitz/NeetCode-150`, etc.) are third-party re-publications of someone else's curation — their own licenses don't cure that. | Hand-author from the public list. |
| `neenza/leetcode-problems`, `kaysss/leetcode-problem-set` (HF), `newfacade/LeetCodeDataset` | ~2900 LeetCode problems: slug, difficulty, topic tags — **and full problem statements** | Varies; most are scrapes. Statements are LeetCode's. | **Do not vendor these.** They carry exactly the verbatim text PROJECT.md forbids. Fine as a cross-check during authoring; never as a committed dependency. |
### 4.2 Enriching metadata: LeetCode GraphQL
### 4.3 Session-only fetch of the exact statement
### 4.4 Catalog schema (prescribed)
- `patterns` is **yours** (the teaching taxonomy, keyed to the per-pattern textbook files and Anki decks). `leetcodeTopicTags` is kept separately as raw input — do not conflate. LeetCode tags are too granular and sometimes misleading for teaching (`array` on everything).
- `lists` as a map from list name → index gives you `grind75 #12` lookup and multi-list membership in one field.
- `restatement` is a one-sentence, in-your-own-words gist, written by you/the agent. It is **not** the statement; it exists so the tutor can present a problem without any fetch and without plagiarism. The full in-own-words presentation is generated at session time from this plus patterns and difficulty.
- Single file, not one file per problem: ~250 entries is small, and one file means one read for problem selection across the mastery model. (Contrast with state, below, where sharding *is* right.)
## 5. State Persistence Format
### 5.1 Verdict: append-only **JSONL** event log + derived **JSON** snapshot + generated **markdown** report
### 5.2 Format comparison
| Format | Verdict | Reasoning |
|---|---|---|
| **JSONL (append-only)** for the event log | **Use** | Appends only → a git diff is always "+N lines", never a rewrite. Two concurrent sessions appending to a line-oriented file essentially cannot corrupt each other's prior lines (worst case: one interleaved line). It is a *log*: an attempt, a hint rung reached, a quiz result are all immutable past events. Rebuilding mastery from it is deterministic, so corruption of the snapshot is recoverable. `jq -c` writes it, `jq -s` folds it, both already available. |
| **JSON** for the derived snapshot | **Use** | The reader is an agent making a selection decision; it wants one `Read` with nested structure, not a fold over 400 events. Strict, unambiguous parsing — no YAML type coercion, no markdown ambiguity. Diff churn doesn't matter because the file is regenerable. |
| **Markdown** for the human report | **Use, generated** | PROJECT.md requires a progress/mastery report the user reads. Generate it on demand into the `What is? / Info / Key takeaways / TL;DR / ELI5` contract. It is a **view**, never an input — nothing parses it back. |
| **YAML** | **Avoid** | Claude Code's own frontmatter aside, YAML is a bad machine-write target: significant whitespace means a mis-indented agent write silently changes meaning; the Norway problem and other implicit type coercions bite on fields like `passed: no`; and multi-line strings have five ways to be wrong. It buys readability you don't need because the markdown report already serves the human. |
| **Markdown-with-frontmatter** as the state format | **Avoid** | Tempting ("both agents and the human read it") but it's the worst of both: YAML's write hazards in the frontmatter *plus* free-text drift in the body, and an agent re-writing the whole file every update means maximum diff churn and maximum blast radius on a bad write. The regenerated `PROGRESS.md` gives you the same human readability with none of the risk. |
| **SQLite** | **Avoid** | Would solve concurrency properly, but requires a `sqlite3` dependency, makes git diffs opaque binary, and makes the state unreadable without a tool — directly against "the user may want to read it too". Overkill for one user and a few hundred events. |
### 5.3 Concurrent-write risk
### 5.4 Event schema (prescribed)
## Installation
# --- Repo scaffold (no package manager involved; the deliverable is markdown) ---
# --- Required CLI tools ---
# mvn 3.9.16 and JDK 21.0.4 are already installed on this machine. Verify:
# --- Anki (manual, one time) ---
# 1. Install Anki (brew install --cask anki)
# 2. Tools > Add-ons > Get Add-ons... > code: 2055492159 > restart Anki
# 3. Disable App Nap (required on macOS):
# 4. Verify:
#    expect: {"result": 6, "error": null}
# --- Maven workspace deps: see the pom.xml in section 3.3. No npm, no pip. ---
## Alternatives Considered
| Recommended | Alternative | When to Use Alternative |
|---|---|---|
| Skills (`.claude/skills/*/SKILL.md`) | Command files (`.claude/commands/*.md`) | Never for this project. Officially "the older format"; no `name`, no `paths`, no bundled directory, no live change detection. |
| Main-conversation skill for the teaching loop | `context: fork` skill, or a subagent | Never for anything interactive — `AskUserQuestion` doesn't exist there and forks see no history. Only for the two read-only/verbose jobs in §1.5. |
| Project `.claude/` | Claude Code plugin | Only if the user later wants this in other repos or to share it. Mechanical migration if skills use `${CLAUDE_SKILL_DIR}`. |
| Project `.claude/` | Personal `~/.claude/skills/` | If the user wants `/practice` available from any directory. Tradeoff: loses git versioning with the catalog and state it depends on, and `${CLAUDE_PROJECT_DIR}` stops pointing at this repo. **Stay project-scoped.** |
| `curl` + `jq` for AnkiConnect | Python `urllib` (README's example) | If a payload grows past comfortable shell quoting — but `curl -d @file` solves that without adding a runtime. |
| `curl` + `jq` for AnkiConnect | An Anki MCP server (`nailuoGG/anki-mcp-server`, 253★) | If AnkiConnect calls become frequent enough that a tool interface beats shell plumbing. Costs: a Node/Python process per session, tool descriptions in context every turn, a third-party dependency on the one piece of the system that writes to the user's real flashcard collection. **Not worth it for ~6 actions.** |
| Java 21 LTS target | Java 25 LTS | Preferable on a clean machine (current LTS, Premier support ≥2030). Install a JDK 25 and change one property. Blocked today only by it not being installed. |
| Java 21 LTS target | Java 26 / 27 | Non-LTS. Never for a repo meant to last through an interview cycle. |
| Maven | Gradle | Only if Kotlin or multi-module enters scope. Agent-parseability of output and the stability of `-Dtest=` both favour Maven here. |
| JUnit 6.1.3 | JUnit 5.13.x | Only if stuck below Java 17. Not the case. |
| Append-only JSONL + derived JSON | Single mutable `mastery.json` | Simpler, and defensible if you are certain the mastery formula will never change. You aren't — PROJECT.md flags "flexible but guided" as an unresolved design tension, which means the formula *will* change. |
| Hand-authored catalog | Vendoring a scraped LeetCode dataset | Never. They bundle statement text, which PROJECT.md forbids. |
## What NOT to Use
| Avoid | Why | Use Instead |
|---|---|---|
| `.claude/commands/*.md` | Officially the older format; lacks `name`/`paths`/bundled files/live reload. A skill already gives you `/practice`. | `.claude/skills/practice/SKILL.md` |
| A subagent (or `context: fork`) for quizzing, the hint ladder, or the mock interview | **`AskUserQuestion` is not available in subagents.** Forks also see no conversation history. The product would be mute. | Main-conversation skill |
| A Claude Code plugin, now | In context on **every** session in every project; manifest + distribution ceremony for a one-user, one-repo tool. Official docs say standalone skills are the baseline. | Project `.claude/` |
| `SessionEnd` hook for persisting mastery state | **1.5-second total budget for all SessionEnd hooks**, no blocking, output discarded. Silent data loss by design. | Write state at explicit checkpoints inside the skill; validate with a `PostToolUse` hook |
| MCQ designs with 5+ options, or `header` over 12 chars | Hard tool limits: 1–4 questions/call, 2–4 options/question, header ≤12 chars. Over-limit calls fail. | 1 correct + up to 3 distractors; terse headers (`Complexity`, `Edge case`) |
| `WebFetch` to obtain *exact* LeetCode wording | Documented as "lossy by design" — a model call re-extracts the page, so verbatim text cannot survive. The page is also client-rendered. | Give the user the URL; or `curl` GraphQL under explicit per-request consent |
| Committing LeetCode `content` (statement HTML), or any dataset containing it | PROJECT.md hard constraint; copyright exposure. | Metadata + your own one-line `restatement` |
| Omitting `"version": 6` from AnkiConnect requests | Defaults to version **4**, whose responses contain **no `error` field** — all failures become silent. | Always `"version": 6`, always check `.error` |
| Treating AnkiConnect HTTP 200 as success | `{"result":null,"error":"..."}` returns 200. | Inspect `.error` on every call |
| `addNotes` without a preflight | One bad note can collapse the whole batch to `{"result":null,"error":"[...]"}`, losing the index mapping. | `canAddNotesWithErrorDetail` → filter → `addNotes` → `notesInfo` verify |
| Timestamps or session ids in an Anki note's `Front` field | Anki's duplicate check keys on the **first field** only. Varying `Front` defeats dedup entirely and the deck fills with near-copies. | Deterministic, stable `Front` per concept; put volatile data in `Back` or tags |
| `maven-compiler-plugin:4.0.0-beta-5`, `assertj-core:4.0.0-M1`, `junit-bom:6.1.0-RC1` | Betas/milestones. `maven-metadata.xml` reports them as `<release>`, which is a trap. | `3.16.0`, `3.27.7`, `6.1.3` |
| `search.maven.org` Solr API for "latest version" | **Verified stale today** — reported surefire 3.5.6 and junit-bom 5.12.2 when the actual releases are 3.6.0 and 6.1.3. | `https://repo1.maven.org/maven2/<path>/maven-metadata.xml` |
| Pinning `junit-jupiter-api` / `junit-jupiter-engine` versions individually | Platform/Jupiter skew → "no tests found" with no useful error. | `junit-bom` import + the aggregate `junit-jupiter` artifact |
| `mvn verify` / `mvn install` for per-problem verification | Runs packaging and install for no benefit; slower and noisier. | `mvn -q -o -B -Dtest=X test` |
| Parsing `mvn` stdout for test results | `-q` suppresses the INFO-level summary; output format is not a contract. | Exit code + `target/surefire-reports/<FQCN>.txt` |
| `-Dtest=Class#method` as the verification path | Sources conflict on Jupiter support (single-test doc says JUnit 4/TestNG only; mojo reference shows `pkg.SomeTest#testMethod`). | One test class per problem; class-level selection only |
| YAML or markdown-frontmatter for mastery state | Significant whitespace + implicit type coercion (`passed: no` → `false`) make it a hazardous agent-write target; whole-file rewrites maximise blast radius. | JSONL event log + derived JSON + generated `PROGRESS.md` |
| Read-modify-write on the state log | The one pattern that actually loses history. | Append-only log; atomic `mv` for the snapshot |
## Stack Patterns by Variant
- Change `maven.compiler.release` to `25` and pin `JAVA_HOME` to it. Nothing else changes — JUnit 6.1.3 and surefire 3.6.0 both support it.
- Because this is a one-property change, do **not** block the roadmap on it.
- Move skills to `~/.claude/skills/`. But catalog and state live in the repo, so the skills must then resolve them through an absolute path or a settings value rather than `${CLAUDE_PROJECT_DIR}`. Added complexity for little gain while this is the only repo. **Defer.**
- Reconsider an Anki MCP server. Until then, `curl` keeps the moving parts visible in the transcript, which is worth a lot while debugging a tutor.
- Then, and only then, add `.claude-plugin/plugin.json` and a marketplace. Design for it now only by using `${CLAUDE_SKILL_DIR}` everywhere.
- The `restatement` field in the catalog becomes load-bearing and needs real care during authoring. Budget for it.
## Version Compatibility
| Package A | Compatible With | Notes |
|---|---|---|
| `junit-bom:6.1.3` | Java **17+** at runtime | Verified in the JUnit 6.1.3 user guide: "JUnit requires Java 17 (or higher) at runtime." Java 21 target satisfies this. |
| `maven-surefire-plugin:3.6.0` | JUnit Platform (Jupiter engine) | Since 3.6.0 Surefire runs all JUnit tests via the JUnit Platform. No explicit provider dependency needed. |
| `maven-compiler-plugin:3.16.0` | Maven 3.9.16, `maven.compiler.release=21` | Use `release` (not `source`+`target`) — it validates against the real JDK 21 API surface even when running on JDK 26. |
| Maven 3.9.16 | JDK 26.0.1 (Homebrew, what `mvn` currently runs on) | Works, but tests fork on JDK 26 unless `JAVA_HOME` is pinned. See §3.6. |
| AnkiConnect | Anki 2.1.x stable | 2.0.x and below unsupported. Send `"version": 6`. |
| Skill `background` field | Claude Code **v2.1.218+** | Same version introduced the extended boolean literals (`yes/no/on/off/1/0`). |
| `${CLAUDE_PROJECT_DIR}` | Claude Code **v2.1.196+** | Required for repo-relative catalog/state paths. |
| `askUserQuestionTimeout` setting | User `settings.json` or `/config` | Values: `60s`, `5m`, `10m`. Leave **unset** for a tutor — a question that auto-closes mid-quiz corrupts the quiz result. |
| Skill `allowed-tools` grants | Cleared "when you send next message" | Multi-turn sessions need `permissions.allow` in `.claude/settings.json` instead. |
## Sources
- <https://code.claude.com/docs/en/skills> — full SKILL.md frontmatter table, directory layouts, substitutions, parsing rules
- <https://code.claude.com/docs/en/slash-commands> — command-file fields; "Command files are the older format"
- <https://code.claude.com/docs/en/sub-agents> — subagent frontmatter table, invocation modes, scope precedence, subagent-vs-inline guidance
- <https://code.claude.com/docs/en/plugins> — "Decide whether you need a plugin"; per-session context cost of an enabled plugin
- <https://code.claude.com/docs/en/hooks> — all event names, config schema, stdin fields, exit codes, **SessionEnd 1.5s budget**, Stop `decision: "block"`
- <https://code.claude.com/docs/en/tools-reference> — exact tool-name strings, `AskUserQuestion` behavior, `askUserQuestionTimeout`, **WebFetch "lossy by design"**, Bash output limits
- <https://code.claude.com/docs/en/agent-sdk/user-input> — **AskUserQuestion limits: 1–4 questions, 2–4 options, header ≤12 chars; "not currently available in subagents"**
- <https://code.claude.com/docs/llms.txt> — doc index used to locate the above
- <https://git.sr.ht/~foosoft/anki-connect> — envelope, `version` 6 vs 4 semantics, every action's params/result, `allowDuplicate`/`duplicateScope`/`duplicateScopeOptions`, `webBindAddress`, `webCorsOriginList`, `apiKey`, App Nap, add-on code 2055492159
- `github.com/FooSoft/anki-connect` — confirmed **archived**, README is a one-line pointer to the above
- Anki first-field duplicate checking — **MEDIUM**, long-standing Anki behaviour, not restated in the AnkiConnect README. Worth a 2-minute empirical check against the live collection before relying on it.
- `https://repo1.maven.org/maven2/.../maven-metadata.xml` — authoritative latest releases: `junit-bom` **6.1.3**, `maven-surefire-plugin` **3.6.0**, `maven-compiler-plugin` **3.16.0** stable (`4.0.0-beta-5` latest), `spotless-maven-plugin` **3.10.3**, `assertj-core` **3.27.7** stable
- <https://docs.junit.org/current/user-guide/> — JUnit 6.1.3; "JUnit requires Java 17 (or higher) at runtime"
- <https://maven.apache.org/surefire/maven-surefire-plugin/examples/single-test.html> — `-Dtest=` syntax, wildcards, `!` exclusion, `%regex[]`; the "JUnit 4.x and TestNG only" note on `#method`
- <https://maven.apache.org/surefire/maven-surefire-plugin/test-mojo.html> — **`failIfNoSpecifiedTests` default `true`, user property `surefire.failIfNoSpecifiedTests`**; `reportsDirectory`, `useFile`, `printSummary`, `redirectTestOutputToFile`, `trimStackTrace` defaults; `pkg.SomeTest#testMethod` shown
- <https://www.oracle.com/java/technologies/java-se-support-roadmap.html> — JDK 25 is current LTS (Sept 2025); next LTS is Java 29 (Sept 2027); JDK 21 moves to OTN licensing from the Oct 2026 CPU
- Local measurement (`mvn -v`, `java -version`, `/usr/libexec/java_home -V`) — **JDK 21.0.4 default, no JDK 25 installed, `mvn` runs on JDK 26**
- <https://github.com/yangshun/tech-interview-handbook> — **MIT** verified in `LICENSE`; Blind 75 tables at `apps/website/contents/best-practice-questions.md`; grind75 question data confirmed **absent** from the repo (only a proxy function)
- `https://leetcode.com/graphql/` — probed live; metadata query works and returns `questionFrontendId`/`title`/`titleSlug`/`difficulty`/`topicTags`/`isPaidOnly`
- `https://leetcode.com/robots.txt` — **verified `Disallow: /graphql` and `Disallow: /api/`**; `/problems/*` not disallowed except submit/interpret/random
- Third-party datasets surveyed (`neenza/leetcode-problems`, `kaysss/leetcode-problem-set`, `newfacade/LeetCodeDataset`, `envico801/Neetcode-150-and-Blind-75`) — **LOW** confidence on their licensing claims; all include statement text. Rejected as dependencies.
- Derived from PROJECT.md's own risk ("corrupting them loses the user's history") plus git-diff and concurrent-write analysis. No source claims; the reasoning is in §5.2 and is open to challenge.
## Open Questions for the Roadmap
<!-- GSD:stack-end -->

<!-- GSD:conventions-start source:CONVENTIONS.md -->
## Conventions

Conventions not yet established. Will populate as patterns emerge during development.
<!-- GSD:conventions-end -->

<!-- GSD:architecture-start source:ARCHITECTURE.md -->
## Architecture

Architecture not yet mapped. Follow existing patterns found in the codebase.
<!-- GSD:architecture-end -->

<!-- GSD:skills-start source:skills/ -->
## Project Skills

No project skills found. Add skills to any of: `.claude/skills/`, `.agents/skills/`, `.cursor/skills/`, or `.github/skills/` with a `SKILL.md` index file.
<!-- GSD:skills-end -->

<!-- GSD:workflow-start source:GSD defaults -->
## GSD Workflow Enforcement

Before using Edit, Write, or other file-changing tools, start work through a GSD command so planning artifacts and execution context stay in sync.

Use these entry points:
- `/gsd-quick` for small fixes, doc updates, and ad-hoc tasks
- `/gsd-debug` for investigation and bug fixing
- `/gsd-execute-phase` for planned phase work

Do not make direct repo edits outside a GSD workflow unless the user explicitly asks to bypass it.
<!-- GSD:workflow-end -->



<!-- GSD:profile-start -->
## Developer Profile

> Profile not yet configured. Run `/gsd-profile-user` to generate your developer profile.
> This section is managed by `generate-claude-profile` -- do not edit manually.
<!-- GSD:profile-end -->

## Katana House Rules

These four rules are load-bearing. Violating any of them corrupts the user's history or
breaks the teaching contract.

1. **Never hand-edit the durable state files.** `state/events.jsonl`, `state/mastery.json`,
   `state/backups/**` and anything under `state/session/` (including `current.json` and
   `CONTINUE-HERE.md`) are written only by `node bin/katana-tools.cjs`. The script owns
   atomicity, the lock, backup rotation and schema validation; an `Edit` or a `Write` on
   those files bypasses all four.
   **`state/scratch/` is the one exception: it is write-through scratch.** Pasted third-party
   statements and raw build logs are written there directly with the `Write` tool, because
   their integrity guarantee is "never committed" (gitignored plus the pre-commit hook), not
   "never hand-edited". Nothing reads `state/scratch/` as state; only paths into it are
   passed around.
2. **Never run `mvn` directly.** Always run `katana-tools test <slug>` (i.e.
   `node bin/katana-tools.cjs test <slug>`). That one function is where the exit code plus
   `target/surefire-reports/<FQCN>.txt` become the verdict (never stdout), and where a
   zero-test run is mapped to `NOT-VERIFIED`.
3. **If you are unsure where a session stands, do not infer it from the conversation.**
   Run `node bin/katana-tools.cjs session resume` and trust it. Compaction destroys
   conversational memory but not disk.
4. **One problem per session invocation.** After the problem is recorded and committed, run
   `/clear` and invoke `/katana-session` again rather than continuing into a second problem.
   Instruction decay is measurable from turn 16 and pronounced by turn 40, and the on-disk
   checkpoint makes the restart free.

The private data repo (`practice/`, `knowledge/`, `state/`) lives outside this repository.
Its path comes from the gitignored `.katana.local.json`. Never write that path into a
committed file.
