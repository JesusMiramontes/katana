<purpose>
Run the `/katana-followup` entry point: an optional, recruiter-style variation on a problem the
user already solved ("now do it without `.sort`"), solved as a new method in its own class
through the normal hint / verify / blind-review loop, recorded as done but never counted in the
user's results.
</purpose>

<core_principle>
A follow-up reinvents nothing. It runs `katana/workflows/session.md`'s own step bodies for
`S5_ATTEMPT`, `S6_HINT`, `S7_VERIFY` and `S8_REVIEW`, with exactly the deltas listed below.
**It never re-enters `session.md`'s `S0_INIT`** (that step sends a follow-up back here) and never
runs `S9_LECTURE`, `S10_RECALL`, `S11R_COMPARE`, `S12_RECORD` or `S13_NEXT` from `session.md`;
this file has its own versions of those.

**Isolation is the CLI's job, not yours.** `followup start` writes `flow: followup` to
`current.json`; from then on `state append` stamps this follow-up's events and every results
reader (mastery, stats, index, note frontmatter) ignores them. Append events exactly as
`session.md` does; never add `flow` or `variant` yourself (the CLI refuses it).

**The canonical invocation shape, fixed early and mandatory in every bash block in this
file:**

```bash
node bin/katana-tools.cjs <noun> <verb> [flags]
```

Bare `node`, repo-relative path, one command per Bash call, **no assignment and no `$( )` command
substitution**. Read the JSON from the tool result directly. **When the result begins with
`@file:`, make a second, separate Bash call**:

```bash
node bin/katana-tools.cjs read-file /path/returned/after/the/@file:/prefix
```
</core_principle>

<deltas>
Every reused `session.md` step body applies these, and only these, changes:

1. **Every `test <slug>` call gets `--followup <id>`** — e.g.
   `node bin/katana-tools.cjs test <slug> --followup <id>`. A plain `test <slug>` is refused while
   a follow-up on that problem is open; if you see that refusal, add the flag and run it again.
2. **Wherever `session.md` passes the catalog record shard path to an agent** (the complexity
   assessor at `S7_VERIFY`, the code reviewer at `S8_REVIEW`), pass `variant_record` from
   `session resume` instead. It is shaped like a catalog record, states the added constraint and
   names the one method to judge. Nothing else about those spawns changes.
3. The solution file is `files.solution` from `session resume` — the follow-up's own class.
4. `S8_REVIEW`'s exit goes to `F9_NOTE` below, not to `session.md`'s `S9_LECTURE`.
</deltas>

<process>

<step name="F0_OPEN" priority="first">
```bash
node bin/katana-tools.cjs session resume
```

- `flow: followup` → say the `announce` sentence, append `session_resumed`, and continue at the
  step for the recorded `state`: `S0_INIT`/`S1_SELECT` → `F1_SELECT`; `S4_SCAFFOLD` → `F4_PREPARE`
  (it is idempotent); `S5_ATTEMPT`…`S8_REVIEW` → that `session.md` step with the deltas;
  `S9_LECTURE` → `F12_RECORD`; skip any step whose token is in `completed_steps`.

  ```bash
  node bin/katana-tools.cjs state append --type session_resumed
  ```

- any other flow in progress → say which, and that `/katana-session` or `/katana-review` resumes
  it; stop.
- nothing in progress → the problem is `$ARGUMENTS`' slug; with no argument, take the most
  recently solved problem whose `followup_status` is `never`:

  ```bash
  node bin/katana-tools.cjs review list --sort age
  ```

  then open the run (this also appends `session_started`):

  ```bash
  node bin/katana-tools.cjs followup start --slug <slug>
  ```

  If `earlier_followups` is not empty, mention them in one line so the new one is different.
</step>

<step name="F1_SELECT">
Read the catalog record and the variation menu:

```bash
node bin/katana-tools.cjs catalog query --ref <slug>
```

Read `katana/references/followup-catalog.md` with the `Read` tool now, every time.

Propose **two** variations from the menu that fit this problem, at the "a recruiter would ask
this next" level: solvable in about 25 minutes by someone who just solved the original, no
harder pattern than the original's. **Word each one only as a ban, a resource limit, or an
input/output change — never name the technique that solves it** ("without sorting, still
O(n log n) or better", never "use a counting array"). Let the user pick one or ask for others,
via one `AskUserQuestion` (`header: "Follow-up"`).

Pick a short kebab-case `id` (e.g. `no-sort`) and the new method's signature: same parameter types
as the original where possible, a name that says the constraint (e.g.
`int[] twoSumNoHashMap(int[] nums, int target)`). Record the choice; it can be replaced until
the files are prepared:

```bash
node bin/katana-tools.cjs followup select --slug <slug> --id <id> --method "<signature>" --constraint "<one line>"
```

If the id was already used, pick another (`<id>-2`). Then:

```bash
node bin/katana-tools.cjs state append --type problem_selected --problem <slug> --json '{"ref":"<slug> follow-up <id>","source":"followup"}'
```

```bash
node bin/katana-tools.cjs session checkpoint --state S1_SELECT --completed problem_selected
```
</step>

<step name="F4_PREPARE">
Create the follow-up's own class and test (never touches the original files), passing 2 to 4
edge cases for the variation:

```bash
node bin/katana-tools.cjs followup prepare --slug <slug> --edge-cases '["<case 1>","<case 2>"]'
```

On `compile_error`: show `detail`; when the signature is the problem, fix it with
`followup select` and prepare again. The result also records the files and restarts the hint
window, so no checkpoint call is needed for `scaffolded`.

Then author the test, in the returned `test` file, the way `session.md`'s `S4_SCAFFOLD` does —
fill only `placeholders_remaining`, add the differential test only if `has_differential` is false
— with two follow-up rules:

- The differential test's reference is a **brute force written inside the test class**, never a
  call to the user's original solution class.
- When the constraint is mechanical (a banned call or type), add one test that reads the
  solution source file, extracts the new method's body, and asserts the banned token is absent
  (e.g. `.sort(`, `HashMap`). Resource limits such as O(1) extra space are judged by the reviewer.

Run it once and expect `FAIL`:

```bash
node bin/katana-tools.cjs test <slug> --followup <id>
```

```bash
node bin/katana-tools.cjs state append --type scaffolded --problem <slug> --json '{"solution":"<solution>","test":"<test>","fqcn":"<fqcn>"}'
```

Tell the user the solution path and that the hint ladder starts again at rung 1 for this
variation. Continue with `session.md`'s `S5_ATTEMPT`, applying the deltas.
</step>

<step name="F9_NOTE">
Reached from `S8_REVIEW`. **Skip if `completed_steps` contains `lecture_written`.** No lecturer
spawn and no textbook merge: teach in chat, at most 6 lines — what the constraint forced to change
and why the new approach works, its complexity next to the original's. Then write the one-row
note (it lives in `knowledge/followups/`, outside the problem notes):

```bash
node bin/katana-tools.cjs followup note --slug <slug> --json '{"id":"<id>","constraint":"<one line>","approach":"<one line>","complexity":"<time / space>","outcome":"<outcome>"}'
```

```bash
node bin/katana-tools.cjs session checkpoint --state S9_LECTURE --completed lecture_written
```
</step>

<step name="F12_RECORD">
**Skip the append if `completed_steps` contains `followup_recorded`**; still run the archive and
the commit (both idempotent). There is no `attempt_finished`, no recompute, no knowledge index
and no frontmatter repair: a follow-up never touches results.

```bash
node bin/katana-tools.cjs state append --type followup_finished --problem <slug> --json '{"followup_id":"<id>","constraint":"<one line>","method":"<signature>","outcome":"<outcome>","max_hint_depth":<n>,"verdict":"<verdict>","dimensions":{"correctness":<1-5>,"complexity":<1-5>,"idiomatic_java":<1-5>}}'
```

```bash
node bin/katana-tools.cjs session checkpoint --state S12_RECORD --completed followup_recorded
```

```bash
node bin/katana-tools.cjs session archive
```

```bash
node bin/katana-tools.cjs record commit --message "followup(<slug>): <id>, <outcome>, hint depth <n>, <verdict>"
```

Close in at most 4 lines: the follow-up is recorded as done, it did not change any result, the
solution and note paths, and `/clear` before the next command.
</step>

<step name="F_ABANDON">
At any step, if the user wants to stop: append `followup_finished` with `"outcome":"abandoned"`
(use the `followup_id` if one was selected, else omit it), then run the same checkpoint, archive
and commit as `F12_RECORD`. Nothing is deleted; the files stay for later.
</step>

</process>

<anti_patterns>
- Running `session.md`'s `S0_INIT`, `S9_LECTURE`, `S10_RECALL` or `S12_RECORD` for a follow-up.
- A plain `test <slug>` (without `--followup <id>`) inside a follow-up.
- Passing the catalog record instead of `variant_record` to the assessor or the reviewer.
- Naming the technique in the variation's wording.
- Calling the user's original solution from the follow-up's tests.
- Appending `attempt_finished` or running `state recompute` for a follow-up.
</anti_patterns>
