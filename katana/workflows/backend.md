<purpose>
The `/katana-backend` drill: interview questions a senior Java backend candidate actually gets,
outside of LeetCode. The answer key is `catalog/backend/topics.json`; a question whose key cannot
be traced to one fact there is not asked.
</purpose>

<core_principle>
Appends events and nothing else; never runs `session checkpoint` or `session archive`. Every
`katana-tools` call uses the canonical shape `node bin/katana-tools.cjs <noun> <verb> [flags]`,
one command per Bash call, with no variable assignment or command substitution.

Questions are asked in English unless the arguments carry `--lang es`. Feedback uses the
language the user normally writes to you in.
</core_principle>

<process>

<step name="B0_TOPIC" priority="first">
Read `catalog/backend/topics.json` with the `Read` tool.

If the argument matches a topic slug or name, use it. Otherwise ask with one `AskUserQuestion`,
`header: "Topic"`, offering four topics: prefer topics with the fewest past `quiz_graded` events
whose `entry` is `backend` (check with `node bin/katana-tools.cjs state read --patterns` and look
for `backend-<topic>` keys); with no history, offer `concurrency`, `spring-core`,
`microservices` and `system-design`.
</step>

<step name="B1_GUARD">
Run `node bin/katana-tools.cjs session resume`, read-only. If a problem session is in progress,
say in one line that this drill leaves it untouched, and continue.
</step>

<step name="B2_MCQ">
Pick up to four facts from the topic, preferring ones not asked recently in this conversation.
For each, write one multiple-choice question in the style of an interviewer's quick check:
a realistic scenario ("A teammate calls a @Transactional method from another method in the same
service and the rollback never happens. Why?"), one correct option keyed to the fact, and three
plausible distractors that a mid-level engineer would actually believe. Never author an `Other`
option; the UI adds it.

Ask all of them in one batched `AskUserQuestion` call. Then give feedback per question: correct
or not, the fact it was keyed to, and one sentence on why the chosen distractor is wrong.
</step>

<step name="B3_OPEN">
Ask one open question as an interviewer would ask it out loud, built from two or three facts of
the topic (e.g. "How would you make this Kafka consumer safe to retry?", "Walk me through how
you'd design a points-accrual service that ingests partner files daily."). For `system-design`,
give a concrete prompt and ask for the structure in the first fact.

The user answers in prose. Score it on two axes, each `pass`, `partial` or `fail`, with evidence:

- `content`: which keyed facts they covered, which they missed, anything factually wrong.
- `delivery`: structured (point first, then reasons), concrete (a real example or trade-off),
  concise (could be said in about two minutes).

Then show a model answer of five to eight sentences in the interview language, and, if the
interview language is English, up to three phrases that would have improved their delivery. If
the user mentions their own experience, encourage tying the answer to it, but never invent
details of their past work.
</step>

<step name="B4_RECORD">
Append one event, with `--patterns backend-<topic>` and no `--problem`:

```bash
node bin/katana-tools.cjs state append --type quiz_graded --patterns backend-<topic> --json '{"entry":"backend","kinds":["mcq","open"],"asked":<n>,"correct":<n>,"free_recall":"<content level>","delivery":"<delivery level>","key_sources":["catalog/backend/topics.json#<topic>"],"lang":"<en|es>"}'
```

Then:

```bash
node bin/katana-tools.cjs state recompute
```

Close with one sentence naming the weakest fact and a suggestion for the next topic. No
percentages. End the workflow.
</step>

</process>

<anti_patterns>
- Asking a question whose answer is not traceable to a fact in `topics.json`.
- Correcting `topics.json` silently mid-drill: if a fact looks wrong, tell the user instead.
- Inventing details about the user's employers or projects.
- Calling `session checkpoint` or `session archive`.
- Showing a percentage.
</anti_patterns>
