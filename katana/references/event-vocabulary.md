# Event Vocabulary

## What is?

The closed set of 18 event types that may ever be appended to `state/events.jsonl`, and
the `v:1` envelope every line is wrapped in. This is the schema spec `bin/lib/state.cjs`
validates against and every later change quotes rather than reinvents.

## Info

### The closed set — exactly 18 types, no others accepted

```
session_started · session_resumed · problem_selected · mode_selected · mode_overridden ·
statement_fetched · hint_used · scaffolded · test_run · attempt_finished ·
review_recorded · lecture_written · quiz_graded · cards_pushed ·
interview_scored · session_ended · review_compared · followup_finished
```

`state append --type <event>` rejects anything outside this list before any filesystem
call. The set was frozen early, even though four of the sixteen
types (`quiz_graded`, `cards_pushed`, `interview_scored`, `session_ended`) are not
emitted until later — replaying the log makes late *formula* changes free, but it
does not make late *schema* changes free. The last two, and the follow-up stamp, are
specified in `review-and-followup.md`. `session_resumed` was added since: one katana session can span several Claude Code transcripts, so the resume boundary needs
to be a recordable event. Its payload field `claude_session_id` — the Claude Code session
id, present only on `session_started` and `session_resumed`, written by the CLI from its
own environment and omitted entirely when that environment supplies none or an invalid
one — is documented in full under "Phase-1-emitted payloads" below.

### The envelope — every line of `events.jsonl` is one JSON object with these keys

```json
{"v":1,"ts":"2026-10-08T19:04:12.000Z","session":"s-20261008-1904","seq":41,
 "event":"attempt_finished","problem":"two-sum","patterns":["arrays-hashing"]}
```

- `v` — schema version, currently always the integer `1`.
- `ts` — ISO timestamp, set by the script at append time, never by the caller.
- `session` — the session id this event belongs to (`s-YYYYMMDD-HHMM`).
- `seq` — monotonic within a session (count of existing lines for that session, plus 1).
- `event` — one of the 18 types above.
- Everything else is payload, merged in at the top level from `--json`. Payload keys
  may never shadow an envelope key (`v`, `ts`, `session`, `seq`, `event`) — `state append`
  rejects any `--json` object that tries.

### Phase-1-emitted payloads

| event | payload keys |
|---|---|
| `session_started` | `claude_session_id` (optional, see above) |
| `session_resumed` | `claude_session_id` (optional, see above) |
| `problem_selected` | `ref` (the raw user reference), `source` (`list`/`slug`/`pattern`/`pasted`) |
| `mode_selected` | `mode` (`teach`/`quiz`/`attempt`/`reveal`), `evidence` (string), `quick` (bool, default false) |
| `mode_overridden` | `mode`, `from`, `quick` (bool, default false) |
| `statement_fetched` | `source` (always `"user-pasted"`), `scratch_path` |
| `hint_used` | `rung` (1-5), `requested` (bool), `evidence` (`{kind, at}`), `gated` (bool, optional), `reason` (string, optional), `jumped_from` (int, optional), `skipped` (int array, optional) |
| `scaffolded` | `solution`, `test`, `fqcn` |
| `test_run` | `verdict`, `tests`, `failures`, `errors`, `skipped` |
| `attempt_finished` | `outcome` (`solved_unaided`/`solved_with_hints`/`revealed`/`abandoned`), `max_hint_depth`, `duration_sec` |
| `review_recorded` | `verdict` (`PASS`/`FAIL`/`NOT-VERIFIED`) |
| `lecture_written` | `note_path` |

`test_run`'s `verdict` may also be `TIMEOUT` (the test process was killed on a wall clock, with
`reason` either `fork-timeout` or `maven-hung`). The reviewer collapses it to `NOT-VERIFIED`;
only the mechanical layer distinguishes it.

The remaining four types (`quiz_graded`, `cards_pushed`, `interview_scored`,
`session_ended`) are accepted by the validator but not emitted yet. A later change
does not need a schema change to start emitting them — only a payload-shape decision
for each, when the time comes.

Payload fields are documented here and are not machine-enforced — `appendEvent`
validates the event name, the slugs, the JSON shape and envelope-key shadowing, and
nothing else; a per-field payload schema would need a new validator, which does not
exist.

### Interview payloads (`/katana-interview`)

| event | payload keys |
|---|---|
| `problem_selected` | as above, with `source: "interview"` |
| `interview_scored` | `verdict`, `dimensions` (`correctness`/`complexity`/`idiomatic_java`, 1-5, from the blind reviewer), `communication` (`clarification`/`approach`/`thinking_aloud`/`testing`, 1-5), `signal` (`strong_hire`/`hire`/`lean_no`/`no_hire`), `hint_requests`, `duration_sec`, `timebox_min`, `overtime_sec`, `lang` |

Mastery-band demotion from `interview_scored` is mastery-band work; the payload is fixed
now so that replay can pick it up later without a schema change.

### The two `hint_used` variants

The payload is the only place an escalation *request* is distinguishable from a hint
*emission* — and the type list is frozen, so this distinction has to be
recorded in the payload now, while a schema change is still free (criterion 3: "the rung
advances only after a logged explicit escalation request following an actual attempt").

| variant | emitted by | payload | meaning |
|---|---|---|---|
| granted | `hint raise` | `{ rung: <new ceiling>, requested: true, evidence: {kind, at}, jumped_from?, skipped? }` | an escalation request the disk-evidence gate allowed; `evidence` is the record that proved an attempt happened since the last raise |
| gated | `hint can-raise`, only when it refuses | `{ rung: <current ceiling>, requested: true, gated: true, reason: "<the returned sentence>" }` | an escalation request that was refused; no hint was emitted |

Two consequences:

- A `gated: true` record is **not** a hint. `state recompute` ignores it when deriving
  `min_hint_depth`, `last_hint_depth` and `max_hint_depth`; otherwise a refused ask would
  inflate the user's recorded hint depth, which is the opposite of what the hint gate wants.
- The user's literal phrasing is deliberately **not** captured. Carrying free text would
  need a new dispatcher flag, and the frozen `katana-tools` surface is worth more than the
  phrasing. `requested: true` plus `gated`/`evidence` make the request auditable, which is
  what criterion 3 actually asks for.

## Key takeaways

- `append` takes **no lock** and never rewrites. A torn write can damage only the final
  line; every reader discards an unparseable trailing line and keeps all earlier lines.
- `mastery.json` is a **derived cache**, fully regenerable by replaying the log.
- `state read` is always a projection, never a dump.
- The 18-type vocabulary is closed; `session_resumed`, `review_compared` and `followup_finished` are the additions made
  beyond the original fifteen, and adding another type later is still a schema change, not
  to be done casually.
- `gated: true` hint_used events are a distinct, auditable record of a refused escalation
  request — they are never counted as a hint when deriving depth signals.

## TL;DR

`events.jsonl` is an append-only log of 18 fixed event types wrapped in a `v:1` envelope.
`mastery.json` is a replay of that log, never a second source of truth. A refused hint
escalation is logged (`gated: true`) but never counted as a hint.

## ELI5

Think of `events.jsonl` like a diary you only add new pages to, never erase or rewrite.
Every page is one of 18 allowed kinds of entry. `mastery.json` is just a summary someone
wrote by reading the whole diary — lost, it's rebuilt by reading the diary again. Asking
for a bigger hint before trying gets written down too, but marked so it never counts as one.
