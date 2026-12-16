/**
 * Cost join — a read-only join of recorded Claude Code session ids to the
 * transcript token totals in `~/.claude/projects/**`, reported per katana
 * session.
 *
 * This module never writes, renames or deletes anything under the Claude
 * projects tree, and it never puts transcript content into its output. The
 * output is counts, minutes and dollars only.
 *
 * Output record shape, one per katana session — the four token buckets are
 * ALWAYS nested, never flat: tokens: { input_tokens, cache_creation_input_tokens,
 * cache_read_input_tokens, output_tokens }. Cache reads are 90-98% of the raw
 * token count and are billed at roughly a tenth of input, so a single combined
 * sum would be dominated by the cheapest component and actively misleading.
 *
 * Three traps measured on this project's own transcripts, each load-bearing:
 *
 *   Trap 1 — duplicate lines. Claude Code writes one line per assistant
 *   content block, each repeating the whole message's `usage`, differing
 *   only in `apiBlockIndex`/`uuid`. Summing every line over-counted one
 *   measured session's cache-read tokens by 81%. Fix: group by `message.id`
 *   and take one record per id — `message.id` alone, never `requestId`
 *   (which would break on a retry).
 *
 *   Trap 2 — subagent transcripts live elsewhere, under
 *   `<session-id>/subagents/agent-*.jsonl`, with zero sidechain lines in the
 *   main file. On a measured session the subagents' deduped cache-read total
 *   was 2.6x the main thread's, so omitting them understates most of a
 *   session's real cost. The sibling `agent-*.meta.json`'s `agentType` is
 *   the reliable attribution key — the subagent file's own
 *   `attributionSkill` is unreliable.
 *
 *   Trap 3 — the `cost-state` line disagrees with the deduped line sum (by
 *   +16% to +192% on one measured session) and must NOT be reconciled with
 *   it. Reported separately, clearly labelled, as an upper bound covering
 *   the whole Claude Code session (including any non-katana work in it).
 *
 *   Trap 4 — `attributionSkill` is only stamped on main-thread lines up to
 *   the user's first reply; Claude Code stops stamping it for the rest of
 *   the same conversation. Filtering main-thread lines by `attributionSkill`
 *   therefore undercounts — measured on one same-tree transcript, 28 stamped
 *   lines (7,785 output tokens) vs 43 unstamped lines (16,760 output tokens)
 *   later in the very same katana session. The subagent rule (meta.json
 *   `agentType`) is unaffected — subagent transcripts are never shared
 *   across skills, so attribution there was never the problem.
 *
 *   Trap 5 — a naive event-window filter (first event's `ts` to last
 *   event's `ts`) still drops both ends of the ONE katana session that
 *   normally owns a whole Claude Code session (House Rule 4: one problem
 *   per session invocation). Measured on one same-tree transcript: 5 lines
 *   before the first katana event (80,626 cache-creation tokens — the skill
 *   and session.md load) and 7 lines after the last event (1.1M cache-read
 *   tokens — the final recap) both belong to that one session. Fix: when a
 *   `claude_session_id` maps to exactly one katana session, count its WHOLE
 *   transcript, no time filter at all. Only when one Claude Code session
 *   hosts more than one katana session (the transcript is genuinely shared)
 *   does a window apply, splitting the transcript between them by each
 *   session's own event `ts` range — and even then, only the
 *   chronologically-first session's window start is extended back to the
 *   transcript's first line (nothing earlier could belong to anyone else).
 *   The last session's window end is deliberately NOT extended forward:
 *   trailing lines past the last recorded event could belong to a katana
 *   session not yet started when the join runs, so they stay unattributed
 *   rather than risk misattribution.
 */

const fs = require('fs');
const path = require('path');
const state = require('./state.cjs');
const paths = require('./paths.cjs');
const core = require('./core.cjs');

function readJsonLines(filePath) {
  const lines = [];
  let skipped = 0;
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf-8');
  } catch {
    return { lines, skipped };
  }
  const rawLines = content.split('\n').filter((l) => l.length > 0);
  for (const rawLine of rawLines) {
    try {
      lines.push(JSON.parse(rawLine));
    } catch {
      skipped += 1;
    }
  }
  return { lines, skipped };
}

/**
 * Scan <projectsRoot>'s immediate subdirectories for a file named exactly
 * <id>.jsonl — the basename
 * match the plan requires, never a derived project-slug path. Returns the
 * first match's absolute path, or null.
 */
function findMainTranscript(projectsRoot, claudeSessionId) {
  let entries;
  try {
    entries = fs.readdirSync(projectsRoot, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(projectsRoot, entry.name, claudeSessionId + '.jsonl');
    if (fs.existsSync(candidate) && path.basename(candidate) === claudeSessionId + '.jsonl') {
      return candidate;
    }
  }
  return null;
}

/** Sibling `<id>/subagents/agent-*.jsonl` files next to a matched main transcript. */
function findSubagentFiles(mainTranscriptPath, claudeSessionId) {
  const projectDir = path.dirname(mainTranscriptPath);
  const subagentsDir = path.join(projectDir, claudeSessionId, 'subagents');
  let entries;
  try {
    entries = fs.readdirSync(subagentsDir);
  } catch {
    return [];
  }
  return entries
    .filter((f) => /^agent-.*\.jsonl$/.test(f))
    .map((f) => path.join(subagentsDir, f));
}

function metaPathFor(subagentJsonlPath) {
  return subagentJsonlPath.replace(/\.jsonl$/, '.meta.json');
}

function emptyTokenBuckets() {
  return {
    input_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    output_tokens: 0,
  };
}

function addUsage(buckets, usage) {
  buckets.input_tokens += usage.input_tokens ?? 0;
  buckets.cache_creation_input_tokens += usage.cache_creation_input_tokens ?? 0;
  buckets.cache_read_input_tokens += usage.cache_read_input_tokens ?? 0;
  // Deliberately NOT adding output_tokens_details.thinking_tokens — it is a
  // subset of output_tokens, not an additional bucket.
  buckets.output_tokens += usage.output_tokens ?? 0;
}

/**
 * Join one Claude Code session id's transcripts (main + katana subagents)
 * into a deduped-by-message.id token total, a message count, a skipped-line
 * count, and the matched file paths (for cost-state lookup). Returns null if
 * the id has no matching main transcript anywhere under projectsRoot.
 *
 * `window` controls which main-thread lines count — three shapes:
 *   - `null`            — unbounded: this claude_session_id belongs to
 *                          exactly one katana session, count the whole
 *                          transcript, no time filter (see Trap 5 above).
 *   - `{ startMs, endMs }` — bounded: the transcript is shared by more than
 *                          one katana session, count only lines whose
 *                          `timestamp` falls in range (inclusive). `startMs`
 *                          may be `-Infinity` for the chronologically-first
 *                          sharing session.
 *   - `'exclude'`        — the transcript is shared, but THIS session's own
 *                          event `ts` values don't parse, so no line in the
 *                          shared transcript can be safely attributed to it.
 */
function joinOneClaudeSession(projectsRoot, claudeSessionId, window) {
  const mainPath = findMainTranscript(projectsRoot, claudeSessionId);
  if (!mainPath) return null;

  const seenMessageIds = new Set();
  const tokens = emptyTokenBuckets();
  let messageCount = 0;
  let skippedLines = 0;

  const { lines: mainLines, skipped: mainSkipped } = readJsonLines(mainPath);
  skippedLines += mainSkipped;

  for (const line of mainLines) {
    if (line.type !== 'assistant') continue;
    if (!line.message || !line.message.usage) continue;
    if (window === 'exclude') continue;
    if (window) {
      const lineMs = Date.parse(line.timestamp);
      if (Number.isNaN(lineMs)) continue;
      if (lineMs < window.startMs || lineMs > window.endMs) continue;
    }
    const id = line.message.id;
    if (id === undefined || id === null) continue;
    if (seenMessageIds.has(id)) continue;
    seenMessageIds.add(id);
    addUsage(tokens, line.message.usage);
    messageCount += 1;
  }

  const subagentFiles = findSubagentFiles(mainPath, claudeSessionId);
  for (const subagentPath of subagentFiles) {
    const metaPath = metaPathFor(subagentPath);
    let meta = null;
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
    } catch {
      continue; // no readable meta.json -> not attributable, skip the whole file
    }
    if (!meta.agentType || !String(meta.agentType).startsWith('katana-')) continue;

    const { lines: subLines, skipped: subSkipped } = readJsonLines(subagentPath);
    skippedLines += subSkipped;

    for (const line of subLines) {
      if (line.type !== 'assistant') continue;
      if (!line.message || !line.message.usage) continue;
      // Subagent files' own attributionSkill is unreliable — every assistant
      // line in a kept (katana-*) subagent file counts.
      const id = line.message.id;
      if (id === undefined || id === null) continue;
      if (seenMessageIds.has(id)) continue;
      seenMessageIds.add(id);
      addUsage(tokens, line.message.usage);
      messageCount += 1;
    }
  }

  return { mainPath, tokens, messageCount, skippedLines };
}

/** Last cost-state line in the main transcript file, or null if absent. */
function lastCostState(mainPath) {
  const { lines } = readJsonLines(mainPath);
  let last = null;
  for (const line of lines) {
    if (line.type === 'cost-state') last = line;
  }
  return last;
}

function costStateUpperBound(mainPath) {
  const costState = lastCostState(mainPath);
  if (!costState) {
    return 'not measured';
  }
  return {
    total_cost_usd: costState.totalCostUSD ?? 'not measured',
    has_unknown_model_cost: costState.hasUnknownModelCost ?? null,
    total_duration_ms: costState.totalDuration ?? null,
    model_usage: costState.modelUsage ?? {},
  };
}

/**
 * The pure fold. { events, projectsRoot } -> one record per katana session.
 */
function joinSessionCosts({ events, projectsRoot }) {
  const bySession = new Map();
  for (const e of events) {
    if (!e.session) continue;
    if (!bySession.has(e.session)) bySession.set(e.session, []);
    bySession.get(e.session).push(e);
  }

  const activeMinutesBySession = state.sessionActiveMinutes(events);

  // Pass 1 — every katana session's own event window, and which katana
  // session(s) each claude_session_id belongs to (global, across the whole
  // log — a shared transcript can't be detected from one session's events
  // alone).
  const ownWindowBySession = new Map();
  const ownersByClaudeId = new Map();
  for (const [sessionId, sessionEvents] of bySession.entries()) {
    const eventMs = sessionEvents.map((e) => Date.parse(e.ts)).filter((t) => !Number.isNaN(t));
    ownWindowBySession.set(
      sessionId,
      eventMs.length > 0 ? { startMs: Math.min(...eventMs), endMs: Math.max(...eventMs) } : null
    );

    for (const e of sessionEvents) {
      if ((e.event === 'session_started' || e.event === 'session_resumed') && e.claude_session_id) {
        if (!ownersByClaudeId.has(e.claude_session_id)) ownersByClaudeId.set(e.claude_session_id, new Set());
        ownersByClaudeId.get(e.claude_session_id).add(sessionId);
      }
    }
  }

  // Pass 2 — for every claude_session_id shared by more than one katana
  // session, the chronologically-first owner (by its own window's startMs)
  // gets its window start extended to the transcript's first line.
  const firstOwnerByClaudeId = new Map();
  for (const [claudeSessionId, owners] of ownersByClaudeId.entries()) {
    if (owners.size <= 1) continue;
    let firstOwner = null;
    let firstStart = Infinity;
    for (const ownerSessionId of owners) {
      const w = ownWindowBySession.get(ownerSessionId);
      if (!w) continue;
      if (w.startMs < firstStart) {
        firstStart = w.startMs;
        firstOwner = ownerSessionId;
      }
    }
    if (firstOwner) firstOwnerByClaudeId.set(claudeSessionId, firstOwner);
  }

  const sessions = [];
  for (const [sessionId, sessionEvents] of bySession.entries()) {
    const claudeSessionIds = [];
    for (const e of sessionEvents) {
      if ((e.event === 'session_started' || e.event === 'session_resumed') && e.claude_session_id) {
        if (!claudeSessionIds.includes(e.claude_session_id)) {
          claudeSessionIds.push(e.claude_session_id);
        }
      }
    }

    const activeMin = activeMinutesBySession.get(sessionId) ?? 0;

    if (claudeSessionIds.length === 0) {
      sessions.push({
        session: sessionId,
        claude_session_ids: [],
        unmatched_claude_session_ids: [],
        tokens: emptyTokenBuckets(),
        message_count: 0,
        skipped_lines: 0,
        active_min: activeMin,
        claude_code_session_upper_bound: 'not measured',
        measured: false,
        reason: 'no-claude-session-id',
      });
      continue;
    }

    const tokens = emptyTokenBuckets();
    let messageCount = 0;
    let skippedLines = 0;
    const unmatched = [];
    const upperBounds = [];
    let anyMatched = false;

    for (const claudeSessionId of claudeSessionIds) {
      const owners = ownersByClaudeId.get(claudeSessionId);
      let window;
      if (!owners || owners.size <= 1) {
        window = null; // sole owner — count the whole transcript, no time filter
      } else {
        const ownWindow = ownWindowBySession.get(sessionId);
        if (!ownWindow) {
          window = 'exclude'; // shared transcript, but this session's own window is unknown
        } else if (firstOwnerByClaudeId.get(claudeSessionId) === sessionId) {
          window = { startMs: -Infinity, endMs: ownWindow.endMs };
        } else {
          window = ownWindow;
        }
      }

      const joined = joinOneClaudeSession(projectsRoot, claudeSessionId, window);
      if (!joined) {
        unmatched.push(claudeSessionId);
        continue;
      }
      anyMatched = true;
      addUsage(tokens, joined.tokens);
      messageCount += joined.messageCount;
      skippedLines += joined.skippedLines;
      upperBounds.push(costStateUpperBound(joined.mainPath));
    }

    // Separate upper-bound key: "not measured" if no matched file carried a
    // cost-state line, otherwise the matched upper bounds (usually one).
    let upperBound = 'not measured';
    const measuredUpperBounds = upperBounds.filter((b) => b !== 'not measured');
    if (measuredUpperBounds.length === 1) {
      upperBound = measuredUpperBounds[0];
    } else if (measuredUpperBounds.length > 1) {
      upperBound = measuredUpperBounds;
    }

    sessions.push({
      session: sessionId,
      claude_session_ids: claudeSessionIds,
      unmatched_claude_session_ids: unmatched,
      tokens,
      message_count: messageCount,
      skipped_lines: skippedLines,
      active_min: activeMin,
      claude_code_session_upper_bound: upperBound,
      measured: anyMatched,
      reason: anyMatched ? undefined : 'no-matching-transcript',
    });
  }

  return sessions;
}

function parseNamedArgs(args, valueFlags) {
  const result = {};
  for (const flag of valueFlags) {
    const idx = args.indexOf(`--${flag}`);
    result[flag] = idx !== -1 && args[idx + 1] !== undefined && !args[idx + 1].startsWith('--')
      ? args[idx + 1]
      : null;
  }
  return result;
}

function cmdCostJoin(args, raw) {
  const { session } = parseNamedArgs(args, ['session']);
  // Follow-up sessions are real time spent, so cost keeps them (readAllEvents).
  const events = state.readAllEvents();
  const projectsRoot = paths.claudeProjectsDir();
  let result = joinSessionCosts({ events, projectsRoot });
  if (session) {
    result = result.filter((r) => r.session === session);
  }
  core.output(result, raw);
}

module.exports = {
  joinSessionCosts,
  cmdCostJoin,
};
