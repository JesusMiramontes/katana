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

1. Ask the user for the absolute path with one `AskUserQuestion`:
   - `header: "Data repo"` (11 characters)
   - options: `Use the default` (the sibling `<parent of the public repo
     (repoRoot)>/katana-practice`), `I will type a path`
2. Run `node bin/katana-tools.cjs record init` — the `katana-tools record` verb that creates
   `<path>` if needed and runs `git init` inside it.
3. Create the tree: `practice/`, `knowledge/problems/`,
   `state/session`, `state/sessions`, `state/backups`, `state/scratch`.
4. Write `<path>/.gitignore` containing exactly:
   ```
   practice/target/
   state/scratch/**
   state/.lock
   ```
5. Write `<path>/README.md`: one paragraph stating this is the private half
   of Katana, holding the user's own solutions, notes, and practice history —
   and that it is NOT the tool. Do not write the public repo's path into it.
6. Write `<publicRepo>/.katana.local.json` with
   `{"data_repo": "<path>", "java_target": "25"}`. This file is gitignored
   (plan 01-01).
7. Re-run `node bin/katana-tools.cjs env doctor` and confirm
   `DATA_REPO_UNCONFIGURED` and `DATA_REPO_INVALID` are both gone.
</step>

<step name="install_hooks">
Fires on `PRECOMMIT_HOOK_MISSING`.

Copy `hooks/pre-commit` to `.git/hooks/pre-commit` in BOTH repos — the
public repo and the data repo — and `chmod +x` both. Verify by comparing the
sha256 of all three files (the committed source plus each installed copy).
State both destination paths in the output.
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
  the generated differential test under `practice/src/test/`, and keep the
  data repo readable despite the committed
  `blockReadsOutsideWorkingDirectories: true`.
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
final state (fixed / still open / requires-user). End with the exact
sentence: "Setup never blocks a session. A remaining blocker means
`katana-session` will degrade — it will tell you which step is unavailable
rather than failing."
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
