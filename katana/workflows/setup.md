<purpose>
Make the Katana practice environment usable end to end (SET-01) and ensure the
PRES-03 pre-commit guard is active in both repos (D-12). Checks and reports;
offers to fix what it can; never mutates without being asked; never hard-fails
a session (D-15).
</purpose>

<core_principle>
Setup never blocks a session. A remaining blocker just means `katana-session`
will degrade and say which step is unavailable, rather than failing outright.
</core_principle>

<required_reading>
Read all files referenced by the invoking skill's execution_context before
starting: @${CLAUDE_PROJECT_DIR}/katana/references/context-budget.md
</required_reading>

<canonical_invocation_rule>
Invoke katana-tools in the exact shape below — bare `node`, repo-relative
path, one command per Bash call. `.claude/settings.json`'s `permissions.allow`
holds command-PREFIX patterns; assigning the call's output to a shell
variable via command substitution, or wrapping it in any other shell
construct, matches none of those patterns and re-prompts the user on every
turn (DUR-05). Never do that anywhere in this workflow:

```bash
node bin/katana-tools.cjs env doctor
```

When a tool result is an `@file:<path>` pointer (the output exceeded the
Bash tool's buffer), make a SEPARATE Bash call:

```bash
node bin/katana-tools.cjs read-file /path/returned/after/the/@file:/prefix
```

Never try to read the pointer any other way.
</canonical_invocation_rule>

<process>

<step name="doctor" priority="first">
Run:

```bash
node bin/katana-tools.cjs env doctor
```

Read the JSON result (follow the `@file:` rule above — `node bin/katana-tools.cjs read-file
<path>` — if it is a pointer).

Narrate the `facts` as plain sentences BEFORE listing any finding, e.g.:
"mvn forks on JDK {facts.mvn_java}; java on PATH is {facts.java_on_path};
the target is {facts.java_target} and it is {resolved ? 'installed' :
'not installed'}."

Then list every finding from `findings[]` with its id, severity, and title.
</step>

<step name="bootstrap_data_repo">
Fires only when `findings` contains `DATA_REPO_UNCONFIGURED` — the private
repo does not exist yet (D-09/D-10).

1. **One `AskUserQuestion`, `header: "Data dir"` (8 characters)**, two options:
   - `Use ./.katana-data` — the default, inside this clone, gitignored, its
     own nested git repo. Describe it in one line as "your practice files
     and history stay local to this clone". This is the recommended option;
     present it first.
   - `I will type a path` — an external directory, for anyone who wants the
     private repo now.
2. **Write `<publicRepo>/.katana.local.json` first, and only when the user
   chose an external path.** On the default path **write nothing** — the
   resolver falls back to `<repoRoot>/.katana-data` with no config file at
   all, which is the point of the default. On the external path write
   `{"data_repo": "<absolute path>", "java_target": "25"}` and state that the
   file is gitignored. **This is the ordering fix:** the config write now
   precedes anything that reads it — `record init` (next step) resolves the
   data-dir path from this file when an external path was chosen, so writing
   the file first is what makes step 3 able to succeed at all.
3. `node bin/katana-tools.cjs record init` — creates the directory if needed
   and `git init`s it. State that the nested `.git` is required: without it,
   a later `record commit` would walk up and stage practice files into the
   public repo.
4. Create the tree: `practice/`, `knowledge/problems/`,
   `state/session`, `state/sessions`, `state/backups`, `state/scratch`.
5. Write `<path>/.gitignore` containing exactly:
   ```
   practice/target/
   state/scratch/**
   state/.lock
   ```
6. Write `<path>/README.md`: one paragraph stating this is the private half
   of Katana, holding the user's own solutions, notes, and practice history —
   and that it is NOT the tool. Do not write the public repo's path into it.
7. Re-run `node bin/katana-tools.cjs env doctor` and confirm
   `DATA_REPO_UNCONFIGURED` and `DATA_REPO_INVALID` are both gone.
8. **On the default path, state in one sentence that no `.claude/settings.local.json`
   is needed** — the two scoped `Edit(...)`
   rules for `.katana-data` are committed in `.claude/settings.json`, so the
   first session runs with no per-user permission write. On an external
   path, the existing absolute-rule flow in `offer_fixes` applies unchanged.
</step>

<step name="install_hooks">
Fires on `PRECOMMIT_HOOK_MISSING`.

Copy `hooks/pre-commit` to `.git/hooks/pre-commit` in BOTH repos — the
public repo and the data repo (on the default path, that destination is
`.katana-data/.git/hooks/pre-commit`) — and `chmod +x` both. State that
`.katana-data` is a real nested git repo that receives its own commits, so
it needs the same guard. **Verify both installations by sha256 rather than
trusting `env fix --id PRECOMMIT_HOOK_MISSING`**, which has historically
installed only into the public repo and left a fresh data repo half
protected: compare the sha256 of all three files (the committed source
plus each installed copy). State both destination paths in the output.
</step>

<step name="offer_fixes">
For each remaining fixable finding, present it and ask before acting. Never
batch fixes.

For `JDK_TARGET_MISSING`: run
`node bin/katana-tools.cjs env fix --id JDK_TARGET_MISSING`, print the
`command` it returns, and STOP there — the user runs the install themselves
(D-15: never mutates without being asked). After the user confirms they ran
it, re-run `env doctor`.

For every other fixable finding (`DATA_REPO_TREE_MISSING`, `POM_MISSING`,
`POM_RELEASE_MISMATCH`, `CLAUDE_SETTINGS_LOCAL_MISSING`), ask, then run
`node bin/katana-tools.cjs env fix --id <finding-id>`.

Before asking about `CLAUDE_SETTINGS_LOCAL_MISSING` specifically, explain to the user:

- This writes four permission rules into `.claude/settings.local.json`, a
  **gitignored**, per-user file — it is never committed.
- The rules let a session write pasted statements into `state/scratch/` and
  the generated differential test under `practice/src/test/`, and add the
  data repo to `additionalDirectories` so reading it does not prompt.
- They carry the absolute path of the user's own private data repo, which is
  exactly why they cannot be committed.
- `.claude/settings.local.json.example` in the repo shows the shape with a
  placeholder path.
- Any rules already in that file are preserved; running `/katana-setup`
  again is safe and will not duplicate or discard them.

After running the fix, tell the user that the new rules take effect in a
**new** Claude Code session, and that the very first session in a fresh
clone also shows a one-time **workspace trust** dialog before any committed
allow rule applies. That dialog is not a permission prompt, and D-12's
zero-prompt acceptance run counts prompts from after it.

**The migration offer** — fires when `findings` contains `DATA_REPO_NO_REMOTE`,
i.e. the user is on the default in-repo dir with no remote. Explain in two
sentences before asking: the practice history lives only in this clone, so
`git clean -fdx` or deleting the clone erases it permanently; moving it to an
external directory makes it independent of this clone and lets the user add
a private remote. Then one `AskUserQuestion`, `header: "Migrate"`
(7 characters), options `Not now` and `Move it outside this clone` —
`Not now` is the default, since the in-repo dir is a perfectly good place to
start and this is an upgrade, not a repair. On acceptance, ask for the target
path, then run:

```bash
node bin/katana-tools.cjs record migrate <path>
```

State what the command does and does not do, so the user can consent: it
refuses a target that exists and is non-empty, copies the directory
**including its git history**, verifies the copy, rewrites
`.katana.local.json` and writes the absolute per-user permission rules,
renames the source to `.katana-data.migrated-<timestamp>` and **never
deletes it**, and **prints** the `git remote add origin …` command without
running it. Nothing is pushed and no remote is created. An existing external
data repo is never migrated or re-pointed by this workflow — this offer only
fires for the default in-repo dir.
</step>

<step name="warm_cache">
On `MAVEN_CACHE_COLD`, run:

```bash
node bin/katana-tools.cjs env fix --id MAVEN_CACHE_COLD
```

Say plainly that this first run downloads the world once, and that every
later session run is offline (`-o`).
</step>

<step name="report">
Print a final table of every finding from the first `env doctor` run and its
final state (fixed / still open / requires-user).

Narrate these four findings explicitly — none of them are fixable by
`env fix`, so none joined the fixable list in `offer_fixes`, and each is
narrated here with the exact command that fixes it:

- `GIT_MISSING` (blocker) — git is not on PATH; state the install command
  `env doctor` returned in the finding's `fix_hint`.
- `GIT_IDENTITY_MISSING` (blocker) — name which of `user.name` / `user.email`
  is missing and print the exact command: `git config --global user.name
  "Your Name" && git config --global user.email "you@example.com"`. State
  why this is a blocker and not a warning: without an identity, the last step
  of every session fails with "Author identity unknown." Katana never writes
  the user's global git config for them.
- `CLAUDE_CODE_VERSION_OLD` (warning) — the documented minimum is **v2.1.196**;
  when the `claude` CLI is not on PATH the doctor reports `unknown`, which is
  not a failure (desktop-app users have no CLI to query).
- `DATA_REPO_NO_REMOTE` (warning) — points at the migration offer above.

**Setup never blocks a session, even though the two new blockers
(`GIT_MISSING`, `GIT_IDENTITY_MISSING`) will flip `env doctor`'s `ok` field
to `false` for a user missing either.** That severity is advice about what
will fail later, not a gate that stops this workflow or the one the user
runs next. End with the exact sentence: "Setup never blocks a session. A
remaining blocker means `katana-session` will degrade — it will tell you
which step is unavailable rather than failing."
</step>

</process>

<anti_patterns>
- Do not run `mvn` directly, even in this workflow — only through
  `katana-tools` (house rule 2).
- Do not write into `state/` by hand — only through `katana-tools` and
  `ensureStateTree()` (house rule 1).
- Do not set `JAVA_HOME` globally and do not create a `toolchains.xml` (D-14)
  — `katana-tools` sets `JAVA_HOME` on the `mvn` child process only.
- Do not run `git` against the data repo directly, even in this workflow — only through
  `katana-tools record` (which resolves the data-repo path itself, so the path never has to be
  composed into a command).
- Never batch fixes; never fix something `env doctor` did not report.
</anti_patterns>
