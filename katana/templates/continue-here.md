# Continue-Here Template

The output contract for `state/session/CONTINUE-HERE.md`, the human/LLM-readable resume
brief rendered atomically on every `session checkpoint`. Copied from GSD's
`templates/continue-here.md` with the Katana field mapping: `phase`→`problem`,
`task`→`state`, plus `hint_ceiling`, `mode`, `quick`, `completed_steps`.

Frontmatter block of the rendered file:

```yaml
---
problem: two-sum
state: S7_VERIFY
mode: attempt
quick: false
hint_ceiling: 2
completed_steps: [problem_selected, mode_selected, scaffolded, test_run]
session: s-20261008-1904
last_updated: 2026-10-08T19:31:40.000Z
---
```

Body sections, in this order:

```markdown
<current_state>
[Where exactly are we? What's the immediate context?]
</current_state>

<completed_work>
[What got done this session - be specific]
</completed_work>

<remaining_work>
[What's left for this problem]
</remaining_work>

<decisions_made>
[Key decisions and why - so next session doesn't re-debate]
</decisions_made>

<blockers>
[Anything stuck or waiting on external factors]
</blockers>

<context>
[Mental state, "vibe", anything that helps resume smoothly]
</context>

<next_action>
[The very first thing to do when resuming]
</next_action>
```

<guidelines>
- Be specific enough that a fresh Claude instance understands immediately
- Include WHY decisions were made, not just what
- The `<next_action>` must be actionable without reading anything else
- **Katana divergence from GSD:** GSD deletes its brief after a user-confirmed resume.
  Katana's resume is automatic and unprompted (D-28), so this file is deleted at clean
  session end (`session archive`), **not** at resume. `session resume` only reads
  `current.json` / renders the announcement — it never deletes anything.
</guidelines>
