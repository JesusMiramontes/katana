# Contributing

## Commit conventions

The history has two eras, and neither is a mistake.

**Up to Phase 4**, the scope in `type(scope): subject` is a **plan or quick-task ID**, not a
module. For example, `feat(03-03)` is Phase 3, plan 3 (`feat(03-03): add katana-progress skill
entry point`); `fix(261209-n2i)` is the quick task dated 2026-12-09 with id `n2i`
(`fix(261209-n2i): route bare help/stuck to S6_HINT and print the textbook merge block only
once`). These IDs resolve to planning artifacts that are intentionally local-only (`.planning/`
is gitignored), so the history from this era is a narrative record rather than a module index.
That is deliberate — the record is not apologized for.

**From Phase 5 onward**, the scope is a **module**: `feat(state)`, `fix(hints)`,
`docs(readme)`, `feat(settings)`. A plan ID may still appear, but only in the commit **body** as
a trailer, e.g. `Plan: 05-02`.

The history is deliberately **not rewritten**: a squash would destroy the development
narrative and invalidate every SHA cited elsewhere in planning documents and docs.

No `Co-Authored-By` trailers are used in this repository.

## Running the tests

```bash
node --test test/*.test.cjs
```

No `npm install` is needed — the suite runs on Node's built-in test runner with zero
dependencies. The scaffold tests do require `mvn` on `PATH`, which CI guarantees.

**Your working tree's `.katana-data/` is your practice history, and it has no remote.** It is
gitignored by design, so there is no copy of it anywhere else. If you run `git clean -fdx` in
this repo, or delete your clone, that history is gone permanently — there is no undo. Before
doing anything destructive to your working tree, move it somewhere safe:
`node bin/katana-tools.cjs record migrate ~/path/to/your-private-practice-repo`.

## Permissions and the two settings files

The committed `.claude/settings.json` is deliberately a short allow list. It grants the katana
CLI plus a single `date -u +%s` call, and nothing else.

Dropping `Bash(cat:*)` and `Bash(git -C:*)` from an earlier draft removed **zero capability**:
`cat` and the read-only `git` forms are in Claude Code's built-in, non-configurable no-prompt
command set and run unprompted regardless of any allow rule. The trim did not make the repo
safer by itself — do not read it that way.

The actual security boundary is the `deny` list (credential paths, `.env` files, `curl`,
`wget`). Deny rules restrict, and they apply before workspace trust is granted — that is where
the real protection lives.

`blockReadsOutsideWorkingDirectories` is deliberately **not** committed. With it on, Claude Code
asks for every shell command its parser cannot statically analyze (`$( )`, `[[ ]]`), even inside
allowed directories, and a per-user `false` in `.claude/settings.local.json` cannot override a
committed `true`. A test in `test/release-hygiene.test.cjs` keeps it out.

`.claude/settings.local.json` is per-user, gitignored, and written by `/katana-setup` with the
absolute path of your private data repo. `.claude/settings.local.json.example` shows its shape.
It must stay untracked: a tracked local settings file is treated as repository-supplied, and its
rules wait for workspace trust before taking effect.

`katana-tools record commit` and `katana-tools read-file` exist for **determinism and data-repo
scoping**, not for prompt removal.

## House rules

- **Never hand-edit the durable state files.** See `CLAUDE.md`'s `## Katana House Rules`, rule 1
  — the script owns atomicity, the lock, backup rotation and schema validation.
- **Never run `mvn` directly.** See rule 2 — `katana-tools test <slug>` is where the verdict is
  computed, never raw `mvn` stdout.
- **Do not infer session state from the conversation.** See rule 3 — compaction destroys
  conversational memory but not disk; `katana-tools session resume` is the source of truth.
- **One problem per session invocation.** See rule 4 — instruction decay is measurable past
  turn 16, and the on-disk checkpoint makes restarting free.

The full text and reasoning for all four rules lives in `CLAUDE.md`; this list is a pointer, not
a copy.

## Repository layout

| Path | Contains |
|---|---|
| `bin/` | The deterministic CLI (`katana-tools.cjs`) and its shared libraries |
| `katana/` | Workflow and reference markdown the agents execute |
| `catalog/` | Problem records and list membership |
| `.claude/` | Skills, agents, and settings |
| `test/` | The Node built-in test runner suite |
| `hooks/` | Git and tool hooks (e.g. the pre-commit secret-scan guard) |

## What is not in this repository

`.planning/` (GSD planning artifacts — plans, research, decisions — is local only and
gitignored), and the private data repo (`practice/`, `knowledge/`, `state/`), whose path lives
only in the gitignored `.katana.local.json`.
