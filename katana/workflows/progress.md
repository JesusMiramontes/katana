<purpose>
Run the `/katana-progress` narrative-report entry point (`MAST-11`): tell the user where they
stand on every DSA pattern, in five ordinal bands with supporting evidence, never a percentage
and never a numeric score — without starting, continuing, or clobbering a problem session.
</purpose>

<core_principle>
This workflow appends no events and writes `current.json` for no reason. It never runs `session
checkpoint` and never runs `session archive`.

**The canonical invocation shape, fixed by plan 01-01 and mandatory in every bash block in this
file:**

```bash
node bin/katana-tools.cjs <noun> <verb> [flags]
```

Bare `node`, repo-relative path, one command per Bash call, **no assignment and no `$( )` command
substitution**. `permissions.allow` holds command-PREFIX patterns, so wrapping the canonical
invocation in a variable assignment plus command substitution matches nothing and re-prompts on
every turn (DUR-05). Read the JSON from the tool result directly. **When the result begins with
`@file:`, make a second, separate Bash call**:

```bash
node bin/katana-tools.cjs read-file /path/returned/after/the/@file:/prefix
```

This rule is stated once here and followed at every step below without restatement.
</core_principle>

<required_reading>
@${CLAUDE_PROJECT_DIR}/katana/references/context-budget.md
@${CLAUDE_PROJECT_DIR}/katana/references/md-section-contract.md
</required_reading>

<process>

<step name="P0_GUARD" priority="first">
Check for an in-progress problem session, **read-only**:

```bash
node bin/katana-tools.cjs session resume
```

If a problem session is in flight, say so in one sentence naming the problem and its state — "you
have `two-sum` in progress at `S5_ATTEMPT`; this report will not touch it" — and continue. This
report never runs `session checkpoint` or `session archive`, so there is nothing to protect beyond
saying so plainly.
</step>

<step name="P1_READ">
Read the per-pattern mastery projection:

```bash
node bin/katana-tools.cjs state read --patterns
```

Read the quick-vs-full session-time comparison (D-13):

```bash
node bin/katana-tools.cjs state read --session-stats
```

Then resolve the data repo path for the later write:

```bash
node bin/katana-tools.cjs paths --pick data_repo
```
</step>

<step name="P2_FILTER">
**The BACK-03 report-assembly guard — independent of the guard already inside `state.cjs`'s
recompute; do not assume one makes the other unnecessary.** Before composing any sentence,
discard every key from `P1_READ`'s result whose name matches `/^backend-/`. A backend-* key must
never be iterated into the report body, the evidence list, or any summary count.

If zero patterns remain after the filter, say so plainly ("no DSA practice logged yet") instead
of rendering an empty report, and end the workflow here.
</step>

<step name="P3_COMPOSE">
For each remaining pattern, build one narrative line:

- If `obs_solve < 3`: say "insufficient evidence" for solving and do not claim a band above
  `attempted` (`MAST-06`).
- If `obs_solve >= 3`: state the `band` plainly and cite up to two entries from `evidence`
  (`{problem, outcome}`) as the supporting evidence `MAST-11` requires, e.g. "guided — solved
  with hints on two-sum, revealed on group-anagrams."

Apply the identical `obs_recall < 3` floor independently on the recall track, citing `recall_band`
separately from the solve band (`MAST-12`) — never averaged, never shown as one number.

**No percentage anywhere** — `quiz_accuracy` or any ratio field is internal only, never printed
(`MAST-05`).

**Render the `--session-stats` result as 2-3 lines, not a markdown table**, appended inside `## Info`
after the per-pattern narrative lines: `knowledge/progress.md` is `progress-report` class with a
`## Info` budget of 40 non-blank lines, and `P4_PROMOTE`'s `validate-md --promote` writes **nothing**
on a budget failure, so a table is a real risk, not a style preference. Render it like:

`Session time (active, idle gaps over 15 minutes excluded) — quick: n=0, insufficient evidence ·
full: n=0, insufficient evidence · unclassified: n=9, median 18.2 min`

Three constraints govern the rendering:

1. **Report `"insufficient evidence"` verbatim** when a bucket's `note` field says so (below n=3
   there is no median to quote). Never substitute a single session's number, never average across
   modes to fill the gap, and never drop the `n`.
2. **Carry the `limitation` field** in one clause: excluding gaps over 15 minutes also drops genuine
   long thinking, so the number is a floor on attention, not a stopwatch.
3. **Frame it as a side-by-side comparison against the full-mode baseline, not a lone number** —
   full sessions already measure a real median on active time, so a bare "under 20 minutes" claim
   for quick mode would be true without quick mode doing anything; the full bucket's own median (or
   its own `"insufficient evidence"`) must appear next to quick's.

Render the whole thing under the five-section contract (`What is?`, `Info`, `Key takeaways`,
`TL;DR`, `ELI5`), with the per-pattern narrative lines plus the session-time comparison inside
`## Info` and `## Key takeaways` naming the one or two patterns most in need of attention (lowest
band, or longest untouched).
</step>

<step name="P4_PROMOTE">
Write the rendered markdown to `<dataRepo>/state/scratch/progress-<timestamp>.md` with the
`Write` tool (house rule 1's named `state/scratch/` exception), then promote it:

```bash
node bin/katana-tools.cjs validate-md --promote '<dataRepo>/state/scratch/progress-<timestamp>.md' --to '<dataRepo>/knowledge/progress.md'
```

If `promoted` is `false`, fix the reported findings in the rendered markdown, write a corrected
scratch file, and retry the promotion — never show the user a report that failed its own
contract.

On success, show the rendered narrative in the chat as well as confirming the promoted file path.

Also state `dataRepo/knowledge/INDEX.md`'s absolute path as a secondary jump-off point — this
report stays the narrative summary; `INDEX.md` is the mechanical per-problem table it points to
for a deeper look. Do not regenerate `INDEX.md` here; it is only ever regenerated at
`S12_RECORD` in `session.md`, never from this workflow.

End the workflow; do not offer to start a problem (house rule 4).
</step>

</process>

<anti_patterns>
- Showing a band computed from fewer than three observations as anything above `attempted`.
- Printing `quiz_accuracy` or any ratio/percentage anywhere in the report.
- Letting a `backend-*` key reach `P3_COMPOSE` without `P2_FILTER`'s guard running first, every
  time — this guard is independent of `state.cjs`'s own guard and must run regardless.
- Calling `session checkpoint` or `session archive` from this workflow.
- Averaging the solve band and the recall band into one number or one band.
</anti_patterns>
