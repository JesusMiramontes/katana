# Problem Presentation Template

`PRES-01` and `PRES-02`'s output contract: what the tutor says at `S2_PRESENT`. This is a spoken
contract, not a written file — the template is the shape of the message, built only from the
catalog record's structured fields, with no pattern label and no grader anchor.

<template>
**{{TITLE}}** ({{DIFFICULTY}}){{LIST_LINE}}

{{RESTATEMENT}}

Signature you are implementing:
```java
{{SIGNATURE}}
```

Constraints:
{{CONSTRAINTS_BULLETS}}

Exact original wording: {{URL}}
</template>

`{{LIST_LINE}}` renders as e.g. ` - blind75 #1` when the reference resolved by list, and as an
empty string otherwise.

<guidelines>

- **Build every word from the catalog record's structured fields** — `title`, `difficulty`,
  `restatement`, `signature`, `constraints`, `url`. Generate nothing from memory of the original
  statement. You cannot paraphrase text you do not have in context, and that is a feature
  (`PITFALLS.md` line 359).
- **Emit no pattern label.** `{{RESTATEMENT}}` and the constraints must not name the technique,
  the data structure, or the pattern slug. The record's `patterns` field is deliberately not a
  placeholder in this template (`PRES-01`). Check the rendered message for the pattern name
  before you send it — no pattern label, ever, in this file's output.
- **Emit no hint.** No "consider using", no "notice that", no complexity target. `optimal_time`,
  `optimal_space`, `required_edge_cases`, and `common_wrong_approaches` are grader anchors and
  must not appear in the presentation — they are the answer.
- **Offer the URL rather than reproducing the original** (`PRES-02`). One line, at the end.
- **When the user pastes a statement instead** (`SESS-05`), write the pasted text to
  `state/scratch/pasted-<slug>-<timestamp>.md` via the `Write` tool, append a `statement_fetched`
  event with `{"source":"user-pasted","scratch_path":"..."}`, and run the session from that text.
  The scratch path is gitignored and the pre-commit hook rejects it, so the statement never
  reaches git (`PRES-03`). Using the `Write` tool here is correct and does not violate CLAUDE.md
  house rule 1: `state/scratch/` is the write-through exception that rule names explicitly, whose
  guarantee is "never committed," not "never hand-edited." Do not restate the rule's protected-path
  list here — CLAUDE.md is the single authoritative copy. Nothing reads `state/scratch/` as state;
  only the path is passed on.
- **Generate fresh examples if you give any.** Do not reproduce the original's example I/O or its
  narrative framing.

</guidelines>
