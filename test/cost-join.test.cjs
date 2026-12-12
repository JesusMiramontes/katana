const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { tempClaudeProjects, tempDataRepo, katana } = require('./helpers.cjs');

// ─── Fixture builders ───────────────────────────────────────────────────────
//
// Fixture transcripts only. No test in this file reads the real Claude Code
// transcript tree or depends on the user's own history — every tree is built
// fresh under a throwaway directory via tempClaudeProjects and pointed at by
// KATANA_CLAUDE_PROJECTS_DIR.

const SESSION_1 = 'aaaaaaaa-0000-0000-0000-000000000001'; // sole owner — dedupe + whole-transcript + subagents + cost-state
const SESSION_2 = 'aaaaaaaa-0000-0000-0000-000000000002'; // live session, no cost-state line
const SESSION_UNMATCHED = 'ffffffff-0000-0000-0000-000000000099'; // never written to disk
const SESSION_TRUNCATED = 'aaaaaaaa-0000-0000-0000-000000000005'; // truncated trailing line
const SESSION_SHARED = 'aaaaaaaa-0000-0000-0000-000000000006'; // one transcript, two katana sessions

function assistantLine({ sessionId, attributionSkill, messageId, usage, isSidechain = false, timestamp = '2026-12-11T00:00:00.000Z' }) {
  return JSON.stringify({
    type: 'assistant',
    sessionId,
    isSidechain,
    ...(attributionSkill !== undefined ? { attributionSkill } : {}),
    apiBlockIndex: 0,
    cwd: '/tmp/fake-project',
    timestamp,
    version: '2.1.277',
    message: { id: messageId, model: 'claude-sonnet-5', usage },
  });
}

function costStateLine(sessionId, totalCostUSD) {
  return JSON.stringify({
    type: 'cost-state',
    sessionId,
    totalCostUSD,
    totalAPIDuration: 500,
    totalDuration: 2000,
    startTime: 1796946979414,
    modelUsage: { 'claude-sonnet-5': { inputTokens: 1, outputTokens: 1 } },
    hasUnknownModelCost: false,
  });
}

function buildFixtureTree() {
  const mainLine1 = assistantLine({
    sessionId: SESSION_1,
    attributionSkill: 'katana-session',
    messageId: 'msg_dup',
    usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 50 },
  });
  // Same message.id as mainLine1 — Claude Code's one-line-per-content-block
  // duplicate. Must contribute its usage exactly once, not twice.
  const mainLine2 = assistantLine({
    sessionId: SESSION_1,
    attributionSkill: 'katana-session',
    messageId: 'msg_dup',
    usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 50 },
  });
  // SESSION_1 is a SOLE owner (only s-1 ever references it) — the whole
  // transcript counts, no time filter at all. These two lines fall outside
  // s-1's event window (00:00:00 to 00:00:01) but must still be counted:
  // real-world analogues are the skill + session.md load before the first
  // katana event, and the final recap after attempt_finished.
  const preSessionLine = assistantLine({
    sessionId: SESSION_1,
    messageId: 'msg_pre_session',
    usage: { input_tokens: 1, cache_creation_input_tokens: 800, cache_read_input_tokens: 1, output_tokens: 1 },
    timestamp: '2026-12-10T23:59:50.000Z',
  });
  const postSessionLine = assistantLine({
    sessionId: SESSION_1,
    messageId: 'msg_post_session',
    usage: { input_tokens: 1, cache_creation_input_tokens: 1, cache_read_input_tokens: 1100, output_tokens: 1 },
    timestamp: '2026-12-11T00:05:00.000Z',
  });
  const unknownTypeLine = JSON.stringify({ type: 'queue-operation', sessionId: SESSION_1 });
  const mainCostState = costStateLine(SESSION_1, 5.0);

  const agentX = assistantLine({
    sessionId: SESSION_1,
    messageId: 'msg_agentx',
    usage: { input_tokens: 5, cache_creation_input_tokens: 50, cache_read_input_tokens: 500, output_tokens: 25 },
    isSidechain: true,
  });
  const agentXMeta = JSON.stringify({ agentType: 'katana-code-reviewer', spawnDepth: 1 });
  const agentY = assistantLine({
    sessionId: SESSION_1,
    messageId: 'msg_agenty',
    usage: { input_tokens: 7, cache_creation_input_tokens: 70, cache_read_input_tokens: 700, output_tokens: 35 },
    isSidechain: true,
  });
  const agentYMeta = JSON.stringify({ agentType: 'gsd-planner', spawnDepth: 1 });

  const liveLine = assistantLine({
    sessionId: SESSION_2,
    attributionSkill: 'katana-session',
    messageId: 'msg_live',
    usage: { input_tokens: 2, cache_creation_input_tokens: 3, cache_read_input_tokens: 4, output_tokens: 5 },
  });

  // SESSION_SHARED is hosted by TWO katana sessions in sequence (s-window-a:
  // 00:00:00-00:00:10, then s-window-b: 00:01:00-00:01:10) — a shared
  // transcript, so the window applies. lineBeforeFirst (before s-window-a's
  // first event) must land on s-window-a, the chronologically-first owner,
  // whose window start is extended back to the transcript's first line.
  // lineAfterLast (after s-window-b's last event) must land on NEITHER —
  // the last owner's window end is deliberately not extended.
  const lineBeforeFirst = assistantLine({
    sessionId: SESSION_SHARED,
    messageId: 'msg_before_first',
    usage: { input_tokens: 2, cache_creation_input_tokens: 20, cache_read_input_tokens: 200, output_tokens: 10 },
    timestamp: '2026-12-10T23:59:50.000Z',
  });
  const lineInSessionA = assistantLine({
    sessionId: SESSION_SHARED,
    messageId: 'msg_in_a',
    usage: { input_tokens: 3, cache_creation_input_tokens: 30, cache_read_input_tokens: 300, output_tokens: 15 },
    timestamp: '2026-12-11T00:00:05.000Z',
  });
  const lineInSessionB = assistantLine({
    sessionId: SESSION_SHARED,
    messageId: 'msg_in_b',
    usage: { input_tokens: 4, cache_creation_input_tokens: 40, cache_read_input_tokens: 400, output_tokens: 20 },
    timestamp: '2026-12-11T00:01:05.000Z',
  });
  const lineAfterLast = assistantLine({
    sessionId: SESSION_SHARED,
    messageId: 'msg_after_last',
    usage: { input_tokens: 999, cache_creation_input_tokens: 999, cache_read_input_tokens: 999, output_tokens: 999 },
    timestamp: '2026-12-11T00:02:00.000Z',
  });

  const truncatedValidLine = assistantLine({
    sessionId: SESSION_TRUNCATED,
    attributionSkill: 'katana-session',
    messageId: 'msg_before_truncation',
    usage: { input_tokens: 1, cache_creation_input_tokens: 1, cache_read_input_tokens: 1, output_tokens: 1 },
  });
  // A crash mid-append: a partial JSON fragment with no trailing newline.
  const truncatedFragment = '{"type":"assistant","sessionId":"' + SESSION_TRUNCATED + '","message":{"id":"msg_tr';

  const root = tempClaudeProjects({
    '-tmp-fake-project': {
      files: {
        [`${SESSION_1}.jsonl`]: [preSessionLine, mainLine1, mainLine2, postSessionLine, unknownTypeLine, mainCostState].join('\n') + '\n',
        [`${SESSION_2}.jsonl`]: liveLine + '\n',
        [`${SESSION_SHARED}.jsonl`]: [lineBeforeFirst, lineInSessionA, lineInSessionB, lineAfterLast].join('\n') + '\n',
        [`${SESSION_TRUNCATED}.jsonl`]: truncatedValidLine + '\n' + truncatedFragment,
      },
      subagents: {
        [SESSION_1]: {
          'agent-x.jsonl': agentX + '\n',
          'agent-x.meta.json': agentXMeta,
          'agent-y.jsonl': agentY + '\n',
          'agent-y.meta.json': agentYMeta,
        },
      },
    },
  });

  return root;
}

function eventsFor({ session, claudeSessionId, startTs = '2026-12-11T00:00:00.000Z', endTs = '2026-12-11T00:00:01.000Z' }) {
  const events = [{
    v: 1, ts: startTs, session, seq: 1, event: 'session_started',
    ...(claudeSessionId ? { claude_session_id: claudeSessionId } : {}),
  }, {
    v: 1, ts: endTs, session, seq: 2, event: 'session_ended',
  }];
  return events;
}

// ─── The pure fold, exercised directly ─────────────────────────────────────

test('msg_dup\'s two lines contribute their usage exactly once, not twice', () => {
  const cost = require('../bin/lib/cost.cjs');
  const projectsRoot = buildFixtureTree();
  const events = eventsFor({ session: 's-1', claudeSessionId: SESSION_1 });
  const [record] = cost.joinSessionCosts({ events, projectsRoot });

  // msg_dup once (10/100/1000/50) + pre-session (1/800/1/1) + post-session
  // (1/1/1100/1) + agent-x's katana-code-reviewer subagent (5/50/500/25).
  // The naive doubled figure for msg_dup alone would add 50 more output.
  assert.equal(record.tokens.output_tokens, 77, 'msg_dup counted once (50), not twice (100)');
  assert.equal(record.tokens.input_tokens, 17, 'msg_dup input_tokens counted once (10), not twice (20)');
});

test('a sole-owner claude_session_id counts the WHOLE transcript — lines before session start and after session end both count', () => {
  const cost = require('../bin/lib/cost.cjs');
  const projectsRoot = buildFixtureTree();
  const events = eventsFor({ session: 's-1', claudeSessionId: SESSION_1 });
  const [record] = cost.joinSessionCosts({ events, projectsRoot });

  // preSessionLine (cache_creation 800, before s-1's window starts) and
  // postSessionLine (cache_read 1100, after s-1's window ends) must both be
  // present — SESSION_1 has exactly one owner (s-1), so no time filter
  // applies at all.
  assert.equal(record.tokens.cache_creation_input_tokens, 951, 'pre-session line (800) is included');
  assert.equal(record.tokens.cache_read_input_tokens, 2601, 'post-session line (1100) is included');
  assert.equal(record.message_count, 4, 'pre-session + msg_dup (deduped) + post-session + agent-x');
});

test('a claude_session_id shared by two katana sessions splits the transcript by event window, first session\'s start extended to the transcript\'s first line', () => {
  const cost = require('../bin/lib/cost.cjs');
  const projectsRoot = buildFixtureTree();
  const events = [
    ...eventsFor({
      session: 's-window-a', claudeSessionId: SESSION_SHARED,
      startTs: '2026-12-11T00:00:00.000Z', endTs: '2026-12-11T00:00:10.000Z',
    }),
    ...eventsFor({
      session: 's-window-b', claudeSessionId: SESSION_SHARED,
      startTs: '2026-12-11T00:01:00.000Z', endTs: '2026-12-11T00:01:10.000Z',
    }),
  ];
  const records = cost.joinSessionCosts({ events, projectsRoot });
  const a = records.find((r) => r.session === 's-window-a');
  const b = records.find((r) => r.session === 's-window-b');

  // s-window-a is chronologically first: its window start is extended back
  // to the transcript's first line, so lineBeforeFirst (before either
  // session's first event) lands on it, along with lineInSessionA.
  assert.equal(a.tokens.input_tokens, 5, 'lineBeforeFirst (2) + lineInSessionA (3)');
  assert.equal(a.message_count, 2);

  // s-window-b is bounded normally — only lineInSessionB falls in its
  // window.
  assert.equal(b.tokens.input_tokens, 4, 'lineInSessionB only');
  assert.equal(b.message_count, 1);

  // lineAfterLast (999s, after s-window-b's last event) belongs to neither —
  // the last owner's window end is deliberately not extended.
  assert.notEqual(a.tokens.input_tokens, 999 + 5);
  assert.notEqual(b.tokens.input_tokens, 999 + 4);
});

test('the agent-x subagent (katana-code-reviewer) IS included', () => {
  const cost = require('../bin/lib/cost.cjs');
  const projectsRoot = buildFixtureTree();
  const events = eventsFor({ session: 's-1', claudeSessionId: SESSION_1 });
  const [record] = cost.joinSessionCosts({ events, projectsRoot });

  // agent-x contributes 5/50/500/25 — present in the combined total of
  // 17/951/2601/77 (pre-session + msg_dup + post-session + agent-x).
  assert.equal(record.tokens.input_tokens, 17);
  assert.equal(record.tokens.cache_creation_input_tokens, 951);
  assert.equal(record.tokens.cache_read_input_tokens, 2601);
  assert.equal(record.tokens.output_tokens, 77);
  assert.equal(record.message_count, 4, 'pre-session + deduped main message + post-session + one subagent message');
});

test('the agent-y subagent (gsd-planner) is excluded', () => {
  const cost = require('../bin/lib/cost.cjs');
  const projectsRoot = buildFixtureTree();
  const events = eventsFor({ session: 's-1', claudeSessionId: SESSION_1 });
  const [record] = cost.joinSessionCosts({ events, projectsRoot });

  // agent-y's usage (7/70/700/35) must not appear — the total would be
  // 24/1021/3301/112 if it leaked in. It stays at 17/951/2601/77.
  assert.equal(record.tokens.input_tokens, 17, 'agent-y (gsd-planner) excluded from input_tokens');
  assert.equal(record.tokens.output_tokens, 77, 'agent-y (gsd-planner) excluded from output_tokens');
  assert.equal(record.message_count, 4, 'agent-y does not add a fifth message');
});

test('the unknown-type line with no usage is skipped without throwing', () => {
  const cost = require('../bin/lib/cost.cjs');
  const projectsRoot = buildFixtureTree();
  const events = eventsFor({ session: 's-1', claudeSessionId: SESSION_1 });
  // Must not throw — the queue-operation line has no `message.usage` at all.
  assert.doesNotThrow(() => cost.joinSessionCosts({ events, projectsRoot }));
  const [record] = cost.joinSessionCosts({ events, projectsRoot });
  assert.equal(record.measured, true, 'the session is still measured despite the unknown-type line');
});

test('the transcript with no cost-state line reports "not measured" for the upper-bound key, never 0', () => {
  const cost = require('../bin/lib/cost.cjs');
  const projectsRoot = buildFixtureTree();
  const events = eventsFor({ session: 's-2', claudeSessionId: SESSION_2 });
  const [record] = cost.joinSessionCosts({ events, projectsRoot });

  assert.equal(record.claude_code_session_upper_bound, 'not measured', 'literal string, not an object or a number');
  assert.notEqual(record.claude_code_session_upper_bound, 0, 'a live session with no cost-state line must never report 0');
});

test('a katana session whose events carry no claude_session_id reports measured: false with a reason, never zero tokens', () => {
  const cost = require('../bin/lib/cost.cjs');
  const projectsRoot = buildFixtureTree();
  const events = eventsFor({ session: 's-3', claudeSessionId: null });
  const [record] = cost.joinSessionCosts({ events, projectsRoot });

  assert.equal(record.measured, false, 'measured is explicitly false, not omitted');
  assert.equal(record.reason, 'no-claude-session-id');
  assert.equal(record.claude_session_ids.length, 0);
});

test('a recorded claude_session_id with no matching .jsonl anywhere under the projects root appears in unmatched_claude_session_ids and contributes nothing', () => {
  const cost = require('../bin/lib/cost.cjs');
  const projectsRoot = buildFixtureTree();
  const events = eventsFor({ session: 's-4', claudeSessionId: SESSION_UNMATCHED });
  const [record] = cost.joinSessionCosts({ events, projectsRoot });

  assert.deepEqual(record.unmatched_claude_session_ids, [SESSION_UNMATCHED]);
  assert.equal(record.measured, false);
  assert.equal(record.tokens.output_tokens, 0);
  assert.equal(record.tokens.input_tokens, 0);
});

test('the four token buckets are reported separately — there is no single combined total in the output', () => {
  const cost = require('../bin/lib/cost.cjs');
  const projectsRoot = buildFixtureTree();
  const events = eventsFor({ session: 's-1', claudeSessionId: SESSION_1 });
  const [record] = cost.joinSessionCosts({ events, projectsRoot });

  assert.equal(typeof record.tokens, 'object');
  assert.equal(typeof record.tokens.output_tokens, 'number');
  assert.equal(typeof record.tokens.input_tokens, 'number');
  assert.equal(typeof record.tokens.cache_creation_input_tokens, 'number');
  assert.equal(typeof record.tokens.cache_read_input_tokens, 'number');
  // No flat/combined "tokens" number anywhere on the record.
  assert.equal(record.tokens.total, undefined, 'no combined total field exists');
  assert.equal(typeof record.tokens, 'object', 'tokens is an object, never collapsed to a single number');
});

test('a transcript file whose last line is truncated mid-JSON is counted in skipped_lines and does not fail the run', () => {
  const cost = require('../bin/lib/cost.cjs');
  const projectsRoot = buildFixtureTree();
  const events = eventsFor({ session: 's-5', claudeSessionId: SESSION_TRUNCATED });
  assert.doesNotThrow(() => cost.joinSessionCosts({ events, projectsRoot }));
  const [record] = cost.joinSessionCosts({ events, projectsRoot });

  assert.equal(record.skipped_lines, 1, 'exactly one unparseable trailing line');
  assert.equal(record.tokens.output_tokens, 1, 'the one valid line before the truncation is still counted');
  assert.equal(record.measured, true, 'a truncated trailing line does not block measurement');
});

// ─── Driven through the CLI (dispatcher wiring, --session filter, output() contract) ──

test('CLI: `cost join` reaches the fold, reads KATANA_CLAUDE_PROJECTS_DIR, and reports all sessions', () => {
  const projectsRoot = buildFixtureTree();
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'state'), { recursive: true });
  fs.writeFileSync(
    path.join(dataRepo, 'state', 'events.jsonl'),
    eventsFor({ session: 's-1', claudeSessionId: SESSION_1 }).map((e) => JSON.stringify(e)).join('\n') + '\n'
    + eventsFor({ session: 's-2', claudeSessionId: SESSION_2 }).map((e) => JSON.stringify(e)).join('\n') + '\n'
  );

  const env = { ...process.env, KATANA_DATA_REPO: dataRepo, KATANA_CLAUDE_PROJECTS_DIR: projectsRoot };
  const { spawnSync } = require('child_process');
  const { ROOT } = require('./helpers.cjs');
  const r = spawnSync('node', [path.join(ROOT, 'bin', 'katana-tools.cjs'), 'cost', 'join'], {
    env, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.length, 2, 'both sessions reported');
  const s1 = result.find((r) => r.session === 's-1');
  assert.equal(s1.tokens.output_tokens, 77);
});

test('CLI: `cost join --session` filters to one session', () => {
  const projectsRoot = buildFixtureTree();
  const dataRepo = tempDataRepo();
  fs.mkdirSync(path.join(dataRepo, 'state'), { recursive: true });
  fs.writeFileSync(
    path.join(dataRepo, 'state', 'events.jsonl'),
    eventsFor({ session: 's-1', claudeSessionId: SESSION_1 }).map((e) => JSON.stringify(e)).join('\n') + '\n'
    + eventsFor({ session: 's-2', claudeSessionId: SESSION_2 }).map((e) => JSON.stringify(e)).join('\n') + '\n'
  );

  const env = { ...process.env, KATANA_DATA_REPO: dataRepo, KATANA_CLAUDE_PROJECTS_DIR: projectsRoot };
  const { spawnSync } = require('child_process');
  const { ROOT } = require('./helpers.cjs');
  const r = spawnSync('node', [path.join(ROOT, 'bin', 'katana-tools.cjs'), 'cost', 'join', '--session', 's-2'], {
    env, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.length, 1, 'only the filtered session is reported');
  assert.equal(result[0].session, 's-2');
  assert.equal(result[0].tokens.output_tokens, 5);
});
