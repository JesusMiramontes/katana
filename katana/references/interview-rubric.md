# Interview Rubric

The communication half of interview scoring, read by `/katana-interview` at `I6_SCORE`. The code half is
`review-rubric.md`, applied unchanged by the blind `katana-code-reviewer`.

## What is?

Fixed anchors for how a candidate communicated in a mock coding interview, plus the table that
turns the code verdict and these levels into one hiring signal. The interviewer scores these
itself: communication lives in the conversation, which the blind reviewer never sees.

## Info

### The four communication sub-dimensions

| sub-dimension | target behaviour | absent looks like |
|---|---|---|
| `clarification` | asks about input size, value ranges, empty or invalid input, duplicates, and the expected output shape before coding | starts coding straight from the statement |
| `approach` | states an approach and its time/space complexity before coding; mentions the brute force and why it improves on it | codes first, explains later or never |
| `thinking_aloud` | narrates decisions while coding, so the interviewer can follow and could help | long silences, then a finished block of code |
| `testing` | walks an example by hand, names edge cases unprompted, finds and fixes their own bug | declares done without checking anything |

### Levels (same ladder as `review-rubric.md`)

- 5: the target behaviour is fully present, with a quote or paraphrase as evidence.
- 4: present with one named gap.
- 3: partly present, only after the interviewer prompted it.
- 2: largely absent; one weak instance.
- 1: the "absent" column is what happened.

Every level carries evidence from the conversation. No evidence means level 1 or 2, never a
generous default.

### Signal table

Apply top to bottom; the first row that matches wins.

| signal | when |
|---|---|
| `no_hire` | verdict is `FAIL` or `NOT-VERIFIED` and the candidate could not describe a working approach |
| `lean_no` | verdict is `FAIL`, or `correctness` ≤ 2, or two or more communication levels ≤ 2, or two or more hint requests |
| `strong_hire` | verdict `PASS`, `correctness` ≥ 4, `complexity` ≥ 4, every communication level ≥ 4, follow-up and extension answered well, within the timebox |
| `hire` | verdict `PASS`, `correctness` ≥ 4, no communication level ≤ 2 |
| `lean_no` | anything else |

Overtime alone never moves the signal more than one
step down.

## Key takeaways

- The code is judged blind; communication is judged from quoted evidence.
- Levels are never averaged; the signal comes from the table.
- Hint requests are recorded and count against the signal, which is what a real interviewer does.

## TL;DR

Four communication levels with evidence, plus the blind code verdict, map through a fixed table
to one of four hiring signals.

## ELI5

The robot checks if the code works without knowing who wrote it. The interviewer writes down how
well you explained yourself, with proof. A simple table turns both into "would hire" or not.
