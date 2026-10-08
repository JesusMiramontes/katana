# Context Budget

Copied and adapted from GSD's `references/context-budget.md`, plus the Katana-specific direction
rules from `ARCHITECTURE.md` Part 6, plus a per-problem session budget. These rules are what keep
a 30-to-80-turn teaching session inside the GOOD tier instead of drifting into context rot.

## What is?

Context budget rules govern what the orchestrator reads, what it hands to subagents, and when it
checkpoints — so a long tutoring session degrades gracefully instead of silently losing the hint
ladder or the mode contract to instruction decay.

## Info

### The two never-read rules (carried over verbatim)

1. **Never** read agent definition files (`agents/*.md`) -- `subagent_type` auto-loads them
2. **Never** inline large files into subagent prompts -- tell agents to read files from disk instead

### Context degradation tiers

| Tier | Usage | Behavior |
|------|-------|----------|
| PEAK | 0-30% | Full operations. Read freely, inline results, no economizing. |
| GOOD | 30-50% | Normal operations. Prefer paths over content, delegate aggressively. |
| DEGRADING | 50-70% | Economize. Minimal inlining, read only what the current step needs. |
| POOR | 70%+ | Emergency mode. **Checkpoint progress immediately.** No new reads unless critical. |

### Katana direction rules

| rule | why |
|---|---|
| The orchestrator never writes anything under `state/` directly — only via `katana-tools` | atomicity, schema validation, lock discipline (CLAUDE.md house rule 1) |
| The orchestrator never runs `mvn` directly — only via `katana-tools test` | one place decides the verdict (CLAUDE.md house rule 2) |
| Subagents never append events | one writer per store, so a failed subagent leaves no phantom event |
| `catalog/` is read-only during a session; only `catalog upsert` writes it | the record is the grader's anchor |
| Every `state read` is a projection, never a dump | `mastery.json` crosses the 50 KB output threshold at around 300 problems |
| Raw `mvn` output and pasted statements go to `state/scratch/` and only the path is passed on | two raw build logs put a session into the POOR tier mid-problem |

### Per-problem budget

**One problem per session invocation.** After `S12_RECORD`, suggest `/clear` then
`/katana-session` rather than continuing into a second problem in the same context — instruction
decay is measurable from turn 16 and pronounced by turn 40 (`PITFALLS.md` line 345), and a fresh
problem deserves a fresh context, not the tail end of a decayed one.

## Key takeaways

- The two never-read rules apply to every subagent spawn in `session.md`, with no exception.
- `subagent_type` auto-loads the agent definition — reading it first doubles the cost for nothing.
- `state read` is always a projection (`--problem`, `--patterns`, `--due`); the raw log and the
  full snapshot never enter the orchestrator's context.
- `state/scratch/` exists precisely so a raw `mvn` log or a pasted statement never counts against
  the conversation's context budget.
- One problem per invocation is a budget decision, not a UX preference — it is the forcing
  function that keeps every session inside the tiers where the hint ladder still holds.

## TL;DR

Never read agent definitions or inline large files into subagent prompts, watch the four
degradation tiers and checkpoint immediately at POOR, route raw output through `state/scratch/`,
keep every `state read` a projection, and run one problem per session invocation with a `/clear`
between problems.

## ELI5

Think of context like a backpack with a weight limit — you don't carry the whole library with
you, you send a runner to fetch exactly the page you need, and when the bag starts feeling heavy
you set it down and start fresh before you drop something important.
