# Katana

Katana is a Claude Code skill pack that acts as an adaptive data-structures-and-algorithms
tutor, interviewer and coach for Java. It drives practice sessions over the Blind 75 list,
scaffolds real Maven solution files you code in, and closes every problem with a lecture, a
recall quiz and an optional recruiter-style follow-up. The tutor is Claude Code itself, not a
programmatic grader — correctness judgement, hinting, quiz authoring and lecture writing are all
done by AI agents. The only
mechanical verification is `mvn test`, run through `katana-tools`, never directly.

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

## Architecture

| Path | What it holds |
|---|---|
| `bin/katana-tools.cjs` | The CLI dispatcher: one `case` per noun, each lazily requiring its own `bin/lib/<noun>.cjs` |
| `bin/lib/` | The deterministic layer — state, catalog, scaffold, maven, hints, markdown, env, record, review, followup |
| `katana/workflows/` | The markdown the skills execute: `session`, `review`, `followup`, `interview`, `quiz`, `progress`, `backend`, `setup` |
| `katana/references/`, `katana/templates/`, `katana/fixtures/` | Rubrics, the md section contract, presentation templates, reviewer-calibration fixtures |
| `catalog/` | Problem records (`problems/*.json`, sharded by pattern), list membership (`lists/`), backend topics |
| `.claude/` | Skills (`/katana-*`), agents (catalog builder, complexity assessor, blind code reviewer, lecturer, blind solution comparer), and the committed permission settings |
| `test/` | `node --test` suite, zero dependencies |
| `hooks/` | The `pre-commit` guard installed into both repos |

This repo is the tool only. A second, private repo holds `practice/`, `knowledge/` and
`state/`; its path lives only in the gitignored `.katana.local.json` and is never written
into a committed file.

## Running the tests

```bash
node --test test/*.test.cjs
```

No `npm install` is needed. The scaffold tests require `mvn` on `PATH`.

## Commit conventions

Module scope in the subject, plan ID as a body trailer. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the decoder, including the plan-ID scopes used in the
project's early history.
