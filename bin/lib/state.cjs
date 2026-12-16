/**
 * State — the append-only event log and its derived snapshot.
 *
 * `events.jsonl` is the source of truth: one JSON object per line, appended with no
 * lock and never rewritten. `mastery.json` is a fully regenerable derived cache,
 * written only atomically under the state lock, with the prior version copied to
 * `state/backups/` first. See katana/references/event-vocabulary.md for the schema.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const core = require('./core.cjs');
const paths = require('./paths.cjs');

// ─── Closed event vocabulary ────────────────────────────────────────

const EVENT_TYPES = Object.freeze([
  'session_started',
  'session_resumed',
  'problem_selected',
  'mode_selected',
  'mode_overridden',
  'statement_fetched',
  'hint_used',
  'scaffolded',
  'test_run',
  'attempt_finished',
  'review_recorded',
  'lecture_written',
  'quiz_graded',
  'cards_pushed',
  'interview_scored',
  'session_ended',
  // Review mode and recruiter follow-ups (see katana/references/review-and-followup.md).
  'review_compared',
  'followup_finished',
]);

// A follow-up never changes the user's results. Every event appended while
// current.json.flow is "followup" is stamped `flow: "followup"` (plus `variant`), but only
// for the event types a follow-up itself emits and only for the follow-up's own problem,
// so a quiz or an interview run alongside it is never swept up. readEvents() then drops
// stamped events for every historical reader (mastery, stats, index, frontmatter), and
// readAllEvents() keeps them for the readers that need them (hint gate, seq, review list).
const FOLLOWUP_STAMPED_TYPES = Object.freeze([
  'session_started', 'session_resumed', 'session_ended', 'problem_selected', 'scaffolded',
  'hint_used', 'test_run', 'review_recorded', 'lecture_written', 'followup_finished',
]);
const SESSION_LIFECYCLE_TYPES = Object.freeze(['session_started', 'session_resumed', 'session_ended']);
const RESERVED_PAYLOAD_KEYS = Object.freeze(['problem', 'patterns', 'flow', 'variant']);

const ENVELOPE_KEYS = ['v', 'ts', 'session', 'seq', 'event'];

// The Claude Code session id is only knowable from inside a live Claude Code
// process. Read it here rather than expanding $CLAUDE_CODE_SESSION_ID in the
// workflow's command string: every workflow call then stays a plain
// `node bin/katana-tools.cjs ...` invocation with nothing for the permission
// parser to balk at, and there is no transcription step.
const CLAUDE_SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAMP_CLAUDE_SESSION_ON = Object.freeze(['session_started', 'session_resumed']);

// The per-attempt completed_steps tokens that `hints.cjs` clears on reset; kept
// here as a shared constant source would be session.cjs, but is not re-exported
// from this module to avoid a circular require. (session.cjs owns completed_steps.)

// ─── Arg parsing ───────────────────────────────────────────────────────────────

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

// ─── Internal: read + parse events.jsonl, tolerating a torn trailing line ─────

/**
 * Read all events from events.jsonl. An unparseable TRAILING line (the result of a
 * crash mid-append) is silently discarded. An unparseable line that is NOT the last
 * one is a hand-edit or real corruption and is a hard error naming the line number.
 */
function isFollowupEvent(e) {
  return !!e && e.flow === 'followup';
}

function readEvents() {
  return readAllEvents().filter((e) => !isFollowupEvent(e));
}

function readAllEvents() {
  const eventsPath = paths.eventsPath();
  if (!fs.existsSync(eventsPath)) return [];

  const content = fs.readFileSync(eventsPath, 'utf-8');
  const lines = content.split('\n').filter((l) => l.length > 0);

  const events = [];
  for (let i = 0; i < lines.length; i++) {
    const isLast = i === lines.length - 1;
    try {
      events.push(JSON.parse(lines[i]));
    } catch (err) {
      if (isLast) {
        // Torn trailing line from a crash mid-append — discard silently.
        continue;
      }
      core.error(
        'events.jsonl is corrupt at line ' + (i + 1) + ' — the log is append-only and ' +
        'should never be hand-edited (see CLAUDE.md house rule 1)'
      );
    }
  }
  return events;
}

function sha256(content) {
  return crypto.createHash('sha256').update(content, 'utf-8').digest('hex');
}

// ─── state append ──────────────────────────────────────────────────────────────

/**
 * The pure append logic, with no call to core.output(). Exported separately so
 * other modules (hints.cjs) can append an event as an internal side effect
 * without writing a second JSON blob onto the current process's stdout — every
 * cmd* function in this codebase calls output() exactly once per CLI invocation.
 */
function appendEvent({ type, problem, patterns, json, standalone = false }) {

  core.assertEnum(type, EVENT_TYPES, 'event type');

  if (problem !== null) {
    core.assertSlug(problem, 'problem slug');
  }

  let patternList = [];
  if (patterns !== null) {
    patternList = patterns.split(',').map((p) => p.trim()).filter((p) => p.length > 0);
    for (const p of patternList) {
      core.assertSlug(p, 'pattern');
    }
  }

  let payload = {};
  if (json !== null) {
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch (err) {
      core.error('--json must be valid JSON: ' + err.message);
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      core.error('--json must parse to a plain object (got: ' + json + ')');
    }
    for (const k of Object.keys(parsed)) {
      if (ENVELOPE_KEYS.includes(k) || RESERVED_PAYLOAD_KEYS.includes(k)) {
        core.error('payload may not override envelope key: ' + k);
      }
    }
    payload = parsed;
  }

  paths.ensureStateTree();

  // Session id: read current.json if present, else mint one.
  let session;
  const currentPath = path.join(paths.sessionDir(), 'current.json');
  // --standalone: an append made by another workflow (quiz, interview, backend) while a
  // follow-up is in progress. It ignores current.json entirely: no session adoption, no stamp.
  const current = standalone ? null : core.readJson(currentPath, null);
  if (current && current.session) {
    session = current.session;
  } else {
    const now = new Date();
    const yyyy = now.getUTCFullYear();
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(now.getUTCDate()).padStart(2, '0');
    const hh = String(now.getUTCHours()).padStart(2, '0');
    const min = String(now.getUTCMinutes()).padStart(2, '0');
    session = `s-${yyyy}${mm}${dd}-${hh}${min}`;
  }

  // seq: count of existing lines in events.jsonl whose session matches, plus 1.
  const existing = readAllEvents().filter((e) => e.session === session);
  const seq = existing.length + 1;

  // claude_session_id: written from the environment, never fabricated. Precedence:
  // an explicit --json claude_session_id wins over the environment value, because a
  // caller passing one is doing so deliberately and the field is not an envelope key
  // so the shadow check above does not stop them — hence this spreads BEFORE payload.
  const envSessionId = process.env.CLAUDE_CODE_SESSION_ID ?? '';
  const stampClaudeSession = STAMP_CLAUDE_SESSION_ON.includes(type) && CLAUDE_SESSION_ID_RE.test(envSessionId);

  const record = {
    v: 1,
    ts: new Date().toISOString(),
    session,
    seq,
    event: type,
    ...(problem !== null ? { problem } : {}),
    ...(patternList.length > 0 ? { patterns: patternList } : {}),
    ...(stampClaudeSession ? { claude_session_id: envSessionId } : {}),
    ...followupStamp(current, type, problem),
    ...payload,
  };

  fs.appendFileSync(paths.eventsPath(), JSON.stringify(record) + '\n');

  return { appended: true, event: type, seq, session };
}

function followupStamp(current, type, problem) {
  if (!current || current.flow !== 'followup') return {};
  if (!FOLLOWUP_STAMPED_TYPES.includes(type)) return {};
  const ownProblem = problem !== null && problem === current.problem;
  const lifecycle = problem === null && SESSION_LIFECYCLE_TYPES.includes(type);
  if (!ownProblem && !lifecycle) return {};
  return { flow: 'followup', ...(current.variant ? { variant: current.variant } : {}) };
}

function cmdStateAppend(args, raw) {
  const { type, problem, patterns, json } = parseNamedArgs(args, ['type', 'problem', 'patterns', 'json']);
  const standalone = args.includes('--standalone');
  const result = appendEvent({ type, problem, patterns, json, standalone });
  core.output(result, raw);
}

// ─── Shared per-problem fold (RESEARCH Pitfall 7) ──────────────────────────────
//
// This fold used to be hand-duplicated between `replayProblem` (below) and
// `cmdStateRecompute`, and the two copies silently diverged depending on whether
// `mastery.json` happened to exist — `state read --problem` would answer
// differently from `state recompute` for the exact same event log. Factored here
// (precedent: the `appendEvent` / `cmdStateAppend` split above) so both call
// sites share one set of predicates and cannot diverge again. Exported alongside
// `emptyProblemAcc` so an equality check between the two replay paths is possible
// to assert mechanically rather than by code review.

const OUTCOME_RANK = { abandoned: 0, revealed: 1, solved_with_hints: 2, solved_unaided: 3 };

// Exported so bin/lib/markdown.cjs's FRONTMATTER_ENUM check and bin/lib/frontmatter.cjs's
// repair command both validate/derive against this one list rather than a second literal.
const OUTCOME_TYPES = Object.freeze(Object.keys(OUTCOME_RANK));

// ─── Mastery engine constants ───────────────────

const K = 0.35; // EWMA responsiveness — the "decaying weight" is intrinsic to this formula
const BAND_ORDER = Object.freeze(['unseen', 'attempted', 'guided', 'independent', 'durable']);
const BAND_WEIGHT = Object.freeze({ unseen: 5, attempted: 4, guided: 3, independent: 2, durable: 1 });
const COLLAPSE_SIGNALS = new Set(['lean_no', 'no_hire']);
const COLLAPSE_VERDICTS = new Set(['FAIL', 'NOT-VERIFIED']);

function emptyProblemAcc() {
  return {
    title: null,
    patterns: [],
    attempts: 0,
    first_attempt: null,
    last_attempt: null,
    best_outcome: null,
    min_hint_depth: null,
    last_hint_depth: null,
    // The *most recent* attempt's/test's values, distinct from best_outcome's
    // all-time-best — a note's frontmatter must describe what actually happened
    // most recently, not the best it ever went (the drift bug this plan fixes).
    last_outcome: null,
    last_max_hint_depth: null,
    last_verdict: null,
    note: null,
    // quiz_* fields are deliberately NOT folded into best_outcome, min_hint_depth or
    // avg_hint_depth — the mastery model requires "can solve" and "can recall" to stay separate
    // signals, and the band computation reads the two groups independently.
    quiz_attempts: 0,
    quiz_asked: 0,
    quiz_correct: 0,
    last_quiz_at: null,
    last_free_recall: null,
    quiz_entries: [],
    // Dimension levels from the most recent review_recorded carrying a `dimensions`
    // object. Not averaged into a score and no verdict is derived from them — the
    // verdict stays the three-valued e.verdict. This is what makes ROADMAP criterion
    // 5 falsifiable: without the levels on disk there is nothing to compare between
    // two sessions.
    last_review_dimensions: null,
  };
}

function foldProblemEvent(acc, e) {
  if (e.patterns) for (const p of e.patterns) if (!acc.patterns.includes(p)) acc.patterns.push(p);

  if (e.event === 'hint_used' && !e.gated) {
    acc.last_hint_depth = e.rung;
    acc.min_hint_depth = acc.min_hint_depth === null ? e.rung : Math.min(acc.min_hint_depth, e.rung);
  }

  if (e.event === 'attempt_finished') {
    acc.attempts += 1;
    if (!acc.first_attempt) acc.first_attempt = e.ts;
    acc.last_attempt = e.ts;
    if (acc.best_outcome === null || (OUTCOME_RANK[e.outcome] ?? -1) > (OUTCOME_RANK[acc.best_outcome] ?? -1)) {
      acc.best_outcome = e.outcome;
    }
    acc.last_outcome = e.outcome;
    acc.last_max_hint_depth = e.max_hint_depth ?? null;
  }

  if (e.event === 'test_run') {
    acc.last_verdict = e.verdict;
  }

  if (e.event === 'lecture_written' && e.note_path) {
    acc.note = e.note_path;
  }

  if (e.event === 'quiz_graded') {
    // Missing asked/correct coerce to 0, missing free_recall/entry stay absent —
    // older events predate this payload shape and must not produce NaN.
    acc.quiz_attempts += 1;
    acc.quiz_asked += e.asked || 0;
    acc.quiz_correct += e.correct || 0;
    acc.last_quiz_at = e.ts;
    if (e.free_recall !== undefined) acc.last_free_recall = e.free_recall;
    if (e.entry !== undefined && !acc.quiz_entries.includes(e.entry)) acc.quiz_entries.push(e.entry);
  }

  if (e.event === 'review_recorded' && e.dimensions) {
    acc.last_review_dimensions = e.dimensions;
  }

  return acc;
}

// ─── Mastery engine pure functions ──────────────
//
// Exported individually for direct unit-testing, same precedent as foldProblemEvent above.
// None of these ever call core.error() — they operate on historical data and must always
// complete and produce a safe-defaulted value, even for a missing/malformed payload field.

function performanceValue(e) {
  if (e.outcome === 'solved_unaided') return 100;
  if (e.outcome === 'solved_with_hints') return Math.max(25, 100 - 15 * (e.max_hint_depth ?? 5));
  if (e.outcome === 'revealed') return 15;
  return 0; // abandoned (or any other/unknown outcome)
}

function recallPerformanceValue(e) {
  if (e.asked > 0) return Math.round((e.correct / e.asked) * 100);
  if (e.free_recall === 'pass') return 100;
  if (e.free_recall === 'partial') return 50;
  if (e.free_recall === 'fail') return 0;
  return 0;
}

function ewmaUpdate(prevScore, prevCount, value) {
  if (prevCount === 0) return value; // first observation: initialize, don't dilute against 0
  return prevScore + K * (value - prevScore);
}

function scoreToBand(score, obsCount) {
  if (obsCount === 0) return 'unseen';
  if (obsCount < 3) return 'attempted'; // evidence floor
  if (score >= 80) return 'durable';
  if (score >= 60) return 'independent';
  if (score >= 35) return 'guided';
  return 'attempted';
}

function stalenessDecay(daysSinceLastTouched) {
  const GRACE_DAYS = 14;
  const MAX_DECAY = 30; // points, out of a 0-100 score
  if (daysSinceLastTouched <= GRACE_DAYS) return 0;
  return Math.min(MAX_DECAY, (daysSinceLastTouched - GRACE_DAYS) * 1.2);
}

function applyInterviewCap(band, lastInterview, lastSuccessfulAttemptTs) {
  if (!lastInterview) return band;
  // No solve evidence exists for this pattern — there is nothing to demote, and the
  // cap must never raise a band.
  if (band === 'unseen' || band === 'attempted') return band;
  const collapsed = COLLAPSE_SIGNALS.has(lastInterview.signal)
    || COLLAPSE_VERDICTS.has(lastInterview.verdict);
  if (!collapsed) return band;
  // A later successful attempt supersedes the collapse and lifts the cap automatically.
  if (lastSuccessfulAttemptTs && lastSuccessfulAttemptTs > lastInterview.ts) return band;

  const capped = Math.max(BAND_ORDER.indexOf('attempted'), BAND_ORDER.indexOf(band) - 1);
  return BAND_ORDER[capped];
}

function selectionWeight(band, daysSinceLastTouched, interviewCapped) {
  let w = BAND_WEIGHT[band] ?? BAND_WEIGHT.unseen;
  w += Math.min(3, (daysSinceLastTouched || 0) / 14); // staleness bonus, capped
  if (interviewCapped) w += 2; // prioritize re-proving after a collapse
  return w;
}

function weightedRandomPick(candidates) {
  const total = candidates.reduce((s, c) => s + c.weight, 0);
  let r = Math.random() * total;
  for (const c of candidates) {
    if ((r -= c.weight) <= 0) return c.id;
  }
  return candidates[candidates.length - 1].id;
}

// ─── state read ────────────────────────────────────────────────────────────────

function replayProblem(events, slug) {
  const relevant = events.filter((e) => e.problem === slug);
  if (relevant.length === 0) return null;

  let acc = emptyProblemAcc();
  for (const e of relevant) acc = foldProblemEvent(acc, e);
  return acc;
}

const IDLE_GAP_MINUTES = 15;

/**
 * Active-time session-stats fold. A free function over the full events
 * array, exported for direct unit-testing, same precedent as foldProblemEvent
 * and replayProblem above.
 *
 * Why wall clock is unusable: a real session in the owner's own log spanned
 * 7,921 wall-clock minutes because the terminal was left open for days. Active
 * time instead sums only the gaps between consecutive events (sorted by `seq`,
 * the deterministic per-session order — never `ts`) within a session, dropping
 * any single gap over IDLE_GAP_MINUTES as idle. A negative or unparseable gap
 * (unparseable `ts`, or events out of order) contributes 0 minutes and never
 * NaN.
 *
 * Classification is last-writer-wins by `seq`: within a session, scan its
 * `mode_selected`/`mode_overridden` events in `seq` order and take the last one
 * that carries a `quick` key. `quick === true` -> bucket `quick`; `quick ===
 * false` -> bucket `full`; no such event carries the key at all -> bucket
 * `unclassified`. Historical fieldless sessions are deliberately NOT folded
 * into `full` — they were never *chosen* as full, the field simply didn't
 * exist yet.
 *
 * Median convention, pinned by test: sort each bucket's active minutes
 * ascending; odd n takes the middle value, even n takes the mean of the two
 * middle values; rounded to one decimal place. Below n = 3 (the evidence floor
 * used elsewhere in this project), median_active_min is null and note is
 * exactly "insufficient evidence" instead of reporting a thin-data median.
 */
/**
 * Per-session active-minutes projection, factored out of sessionStats so cost.cjs
 * can consume the exact same definition rather than a second one (the "cost
 * and time come from one definition" rule). Groups by the `session` envelope
 * field, sorted by `seq` (never `ts`), with the same idle-gap exclusion
 * (gap >= 0 && gap <= IDLE_GAP_MINUTES) as before — a negative or unparseable
 * gap contributes 0, never NaN. Returns a Map<sessionId, number>.
 */
function sessionActiveMinutes(events) {
  const bySession = new Map();
  for (const e of events) {
    if (!e.session) continue;
    if (!bySession.has(e.session)) bySession.set(e.session, []);
    bySession.get(e.session).push(e);
  }

  const result = new Map();
  for (const [sessionId, sessionEvents] of bySession.entries()) {
    const sorted = sessionEvents.slice().sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

    let activeMinutes = 0;
    for (let i = 1; i < sorted.length; i++) {
      const prevTs = Date.parse(sorted[i - 1].ts);
      const curTs = Date.parse(sorted[i].ts);
      if (Number.isNaN(prevTs) || Number.isNaN(curTs)) continue;
      const gap = (curTs - prevTs) / 60000;
      if (gap >= 0 && gap <= IDLE_GAP_MINUTES) activeMinutes += gap;
    }

    result.set(sessionId, activeMinutes);
  }
  return result;
}

function sessionStats(events) {
  const bySession = new Map();
  for (const e of events) {
    if (!e.session) continue;
    if (!bySession.has(e.session)) bySession.set(e.session, []);
    bySession.get(e.session).push(e);
  }

  const activeMinutesBySession = sessionActiveMinutes(events);

  const buckets = { quick: [], full: [], unclassified: [] };

  for (const [sessionId, sessionEvents] of bySession.entries()) {
    const sorted = sessionEvents.slice().sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

    const activeMinutes = activeMinutesBySession.get(sessionId) ?? 0;

    let quickFlag = null; // null = unclassified, true = quick, false = full
    for (const e of sorted) {
      if (e.event !== 'mode_selected' && e.event !== 'mode_overridden') continue;
      if (Object.prototype.hasOwnProperty.call(e, 'quick')) {
        quickFlag = e.quick === true;
      }
    }

    const bucketName = quickFlag === null ? 'unclassified' : (quickFlag ? 'quick' : 'full');
    buckets[bucketName].push(activeMinutes);
  }

  function median(values) {
    const sorted = values.slice().sort((a, b) => a - b);
    const n = sorted.length;
    if (n % 2 === 1) return sorted[(n - 1) / 2];
    return (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  }

  function summarize(values) {
    const n = values.length;
    if (n < 3) {
      return { n, median_active_min: null, note: 'insufficient evidence' };
    }
    return { n, median_active_min: Math.round(median(values) * 10) / 10, note: null };
  }

  return {
    quick: summarize(buckets.quick),
    full: summarize(buckets.full),
    unclassified: summarize(buckets.unclassified),
    idle_gap_minutes: IDLE_GAP_MINUTES,
    limitation: 'Gaps longer than 15 minutes are excluded as idle, which also drops genuine long thinking.',
  };
}

function cmdStateRead(args, raw) {
  const hasProblem = args.includes('--problem');
  const hasPatterns = args.includes('--patterns');
  const hasDue = args.includes('--due');
  const hasSessionStats = args.includes('--session-stats');

  if (!hasProblem && !hasPatterns && !hasDue && !hasSessionStats) {
    core.error('Usage: katana-tools state read --problem <slug> | --patterns | --due | --session-stats');
  }

  if (hasSessionStats) {
    core.output(sessionStats(readEvents()), raw);
    return;
  }

  if (hasDue) {
    core.output(computeDue(), raw);
    return;
  }

  if (hasProblem) {
    const { problem } = parseNamedArgs(args, ['problem']);
    core.assertSlug(problem, 'problem slug');

    const snapshot = core.readJson(paths.masteryPath(), null);
    if (snapshot && snapshot.problems && snapshot.problems[problem]) {
      core.output(snapshot.problems[problem], raw);
      return;
    }

    // Snapshot missing or stale — replay on the fly.
    const events = readEvents();
    const replayed = replayProblem(events, problem);
    core.output(replayed || emptyProblemAcc(), raw);
    return;
  }

  if (hasPatterns) {
    const snapshot = core.readJson(paths.masteryPath(), null);
    if (snapshot && snapshot.patterns) {
      const out = {};
      for (const [pattern, data] of Object.entries(snapshot.patterns)) {
        if (/^backend-/.test(pattern)) {
          // Backend patterns: no band/recall_band projected for a backend-* pattern — only
          // the pre-existing four fields, same shape as before mastery bands existed.
          out[pattern] = {
            problems_seen: data.problems_seen,
            problems_solved_unaided: data.problems_solved_unaided,
            avg_hint_depth: data.avg_hint_depth,
            last_touched: data.last_touched,
          };
          continue;
        }

        const { band, interviewCapped } = computePatternBand(data);

        const recallBand = scoreToBand(data.recall_score ?? 0, data.obs_recall || 0);

        out[pattern] = {
          problems_seen: data.problems_seen,
          problems_solved_unaided: data.problems_solved_unaided,
          avg_hint_depth: data.avg_hint_depth,
          last_touched: data.last_touched,
          band,
          obs_solve: data.obs_solve || 0,
          recall_band: recallBand,
          obs_recall: data.obs_recall || 0,
          evidence: data.evidence || [],
          interview_capped: interviewCapped,
        };
      }
      core.output(out, raw);
      return;
    }
    core.output({}, raw);
    return;
  }
}

// ─── Mastery read-time helpers ──────────────────────

function daysSince(isoTs) {
  if (!isoTs) return Infinity;
  const ms = Date.now() - new Date(isoTs).getTime();
  return ms / (1000 * 60 * 60 * 24);
}

/**
 * Shared read-time sequence — daysSince -> stalenessDecay -> scoreToBand ->
 * applyInterviewCap — factored so `cmdStateRead`'s `--patterns` branch and
 * `computeDue` cannot silently diverge (same precedent as foldProblemEvent
 * above).
 */
function computePatternBand(data) {
  const days = daysSince(data.last_touched);
  const decayedScore = (data.score ?? 0) - stalenessDecay(days);
  const uncappedBand = scoreToBand(decayedScore, data.obs_solve || 0);
  const band = applyInterviewCap(uncappedBand, data.last_interview, data.last_successful_attempt_ts);
  return { band, interviewCapped: band !== uncappedBand, days };
}

/**
 * state read --due: a weighted-random single-pattern recommendation over the full
 * DSA pattern universe (catalog/patterns.json — never backend-*), restricted to
 * one pattern during acquisition and otherwise biased, never
 * determined, by band/staleness/interview-collapse.
 */
function computeDue() {
  const catalog = core.readJson(paths.catalogPatternsPath(), { patterns: {} });
  const universe = Object.keys(catalog.patterns || {});

  const snapshot = core.readJson(paths.masteryPath(), null);
  const masteryPatterns = (snapshot && snapshot.patterns) || {};

  const perPattern = {};
  for (const pat of universe) {
    const data = masteryPatterns[pat];
    if (!data) {
      perPattern[pat] = { obsSolve: 0, band: 'unseen', daysSinceLastTouched: Infinity, interviewCapped: false };
      continue;
    }
    const { band, interviewCapped, days } = computePatternBand(data);
    perPattern[pat] = {
      obsSolve: data.obs_solve || 0,
      band,
      daysSinceLastTouched: days,
      interviewCapped,
    };
  }

  // Acquisition: the pattern with the most recent last_touched among those with
  // 0 < obs_solve < 3 — blocked practice, restricted to this one pattern.
  let acquisitionPattern = null;
  let acquisitionMostRecentDays = Infinity;
  for (const pat of universe) {
    const p = perPattern[pat];
    if (p.obsSolve > 0 && p.obsSolve < 3 && p.daysSinceLastTouched < acquisitionMostRecentDays) {
      acquisitionPattern = pat;
      acquisitionMostRecentDays = p.daysSinceLastTouched;
    }
  }

  if (acquisitionPattern) {
    const p = perPattern[acquisitionPattern];
    return {
      pattern: acquisitionPattern,
      reason: `continuing ${acquisitionPattern}, still inside the first three observations`,
      acquisition: true,
      obs_solve: p.obsSolve,
      band: p.band,
      withhold_label: false,
      candidates: [{ pattern: acquisitionPattern, weight: 1 }],
    };
  }

  const candidates = universe.map((pat) => {
    const p = perPattern[pat];
    const weight = selectionWeight(p.band, p.daysSinceLastTouched, p.interviewCapped);
    return { pat, p, weight };
  });

  const winnerId = weightedRandomPick(candidates.map((c) => ({ id: c.pat, weight: c.weight })));
  const winner = candidates.find((c) => c.pat === winnerId);

  // Reason = whichever term dominated the winner's own weight.
  const bandTerm = BAND_WEIGHT[winner.p.band] ?? BAND_WEIGHT.unseen;
  const stalenessTerm = Math.min(3, (winner.p.daysSinceLastTouched || 0) / 14);
  const collapseTerm = winner.p.interviewCapped ? 2 : 0;
  let reason = 'lowest band';
  if (collapseTerm >= bandTerm && collapseTerm >= stalenessTerm && collapseTerm > 0) {
    reason = 're-proving after an interview collapse';
  } else if (stalenessTerm >= bandTerm && stalenessTerm > 0) {
    reason = 'longest untouched';
  }

  return {
    pattern: winnerId,
    reason,
    acquisition: winner.p.obsSolve < 3,
    obs_solve: winner.p.obsSolve,
    band: winner.p.band,
    withhold_label: true,
    candidates: candidates.map((c) => ({ pattern: c.pat, weight: c.weight })),
  };
}

// ─── state recompute ────────────────────────────────────────────────────────────

function cmdStateRecompute(raw) {
  const events = readEvents();

  const problems = {};
  const patterns = {};

  for (const e of events) {
    if (e.problem) {
      if (!problems[e.problem]) problems[e.problem] = emptyProblemAcc();
      problems[e.problem] = foldProblemEvent(problems[e.problem], e);
    }

    if (e.patterns) {
      for (const pat of e.patterns) {
        if (!patterns[pat]) {
          patterns[pat] = {
            problems_seen: new Set(),
            problems_solved_unaided: new Set(),
            hint_depths: [],
            last_touched: null,
            // Per-pattern quiz aggregates — see quiz_accuracy comment below.
            quizzes: 0,
            quiz_asked: 0,
            quiz_correct: 0,
            last_quizzed_at: null,
            // Mastery-engine accumulators — ordered event capture for the
            // EWMA folds below, plus the interview-collapse and evidence tracking.
            attemptEvents: [],
            quizEvents: [],
            lastInterview: null,
            lastSuccessfulAttemptTs: null,
            evidence: [],
          };
        }
        const pt = patterns[pat];
        if (e.problem) pt.problems_seen.add(e.problem);
        if (e.event === 'attempt_finished' && e.outcome === 'solved_unaided' && e.problem) {
          pt.problems_solved_unaided.add(e.problem);
        }
        if (e.event === 'hint_used' && !e.gated) {
          pt.hint_depths.push(e.rung);
        }
        if (e.event === 'quiz_graded') {
          pt.quizzes += 1;
          pt.quiz_asked += e.asked || 0;
          pt.quiz_correct += e.correct || 0;
          pt.last_quizzed_at = e.ts;
        }
        if (e.event === 'attempt_finished') {
          pt.attemptEvents.push({ ts: e.ts, outcome: e.outcome, max_hint_depth: e.max_hint_depth });
          if (e.outcome === 'solved_unaided' || e.outcome === 'solved_with_hints') {
            pt.lastSuccessfulAttemptTs = e.ts;
          }
          if (e.problem) {
            pt.evidence.push({ problem: e.problem, outcome: e.outcome });
            if (pt.evidence.length > 3) pt.evidence.shift();
          }
        }
        if (e.event === 'quiz_graded') {
          pt.quizEvents.push({ ts: e.ts, asked: e.asked, correct: e.correct, free_recall: e.free_recall });
        }
        if (e.event === 'interview_scored') {
          if (!pt.lastInterview || e.ts > pt.lastInterview.ts) {
            pt.lastInterview = { ts: e.ts, signal: e.signal, verdict: e.verdict };
          }
        }
        if (!pt.last_touched || e.ts > pt.last_touched) {
          pt.last_touched = e.ts;
        }
      }
    }
  }

  const patternsOut = {};
  for (const [pat, pt] of Object.entries(patterns)) {
    const avgHintDepth = pt.hint_depths.length > 0
      ? pt.hint_depths.reduce((a, b) => a + b, 0) / pt.hint_depths.length
      : null;
    // quiz_accuracy is an internal aggregate, not a displayed number
    // forbids showing percentages to the user. The band computation consumes this.
    const quizAccuracy = pt.quiz_asked > 0
      ? Math.round((pt.quiz_correct / pt.quiz_asked) * 100) / 100
      : null;

    // A backend-* pattern never gets a score/band — the EWMA folds below
    // are skipped entirely for it, but the pre-existing fields above are still
    // projected unchanged so the existing "backend quiz events land under their
    // own backend-* pattern key" test keeps passing.
    const isBackend = /^backend-/.test(pat);
    let score = null, obsSolve = 0, recallScore = null, obsRecall = 0;
    if (!isBackend) {
      for (const e of pt.attemptEvents) {
        score = ewmaUpdate(score ?? 0, obsSolve, performanceValue(e));
        obsSolve += 1;
      }
      for (const e of pt.quizEvents) {
        recallScore = ewmaUpdate(recallScore ?? 0, obsRecall, recallPerformanceValue(e));
        obsRecall += 1;
      }
    }

    patternsOut[pat] = {
      problems_seen: pt.problems_seen.size,
      problems_solved_unaided: pt.problems_solved_unaided.size,
      avg_hint_depth: avgHintDepth,
      last_touched: pt.last_touched,
      quizzes: pt.quizzes,
      quiz_asked: pt.quiz_asked,
      quiz_correct: pt.quiz_correct,
      quiz_accuracy: quizAccuracy,
      last_quizzed_at: pt.last_quizzed_at,
      // Band is never stored here — it must be computed read-time only.
      score: isBackend ? null : score,
      obs_solve: isBackend ? 0 : obsSolve,
      recall_score: isBackend ? null : recallScore,
      obs_recall: isBackend ? 0 : obsRecall,
      evidence: isBackend ? [] : pt.evidence,
      last_interview: isBackend ? null : pt.lastInterview,
      last_successful_attempt_ts: isBackend ? null : pt.lastSuccessfulAttemptTs,
      _excluded: isBackend ? 'backend-pattern' : undefined,
    };
  }

  const eventsContent = fs.existsSync(paths.eventsPath())
    ? fs.readFileSync(paths.eventsPath(), 'utf-8')
    : '';

  const snapshot = {
    version: 1,
    generated_at: new Date().toISOString(),
    events_consumed: events.length,
    events_sha: sha256(eventsContent),
    problems,
    patterns: patternsOut,
  };

  let backup = null;

  core.withStateLock(paths.stateDir(), () => {
    const masteryPath = paths.masteryPath();
    if (fs.existsSync(masteryPath)) {
      const isoStamp = new Date().toISOString().replace(/:/g, '-');
      backup = path.join(paths.backupsDir(), `mastery.${isoStamp}.json`);
      fs.mkdirSync(paths.backupsDir(), { recursive: true });
      fs.copyFileSync(masteryPath, backup);
    }

    // Prune backups/ to the 10 most recent mastery.*.json files.
    fs.mkdirSync(paths.backupsDir(), { recursive: true });
    const backupFiles = fs.readdirSync(paths.backupsDir())
      .filter((f) => /^mastery\..*\.json$/.test(f))
      .map((f) => ({ name: f, mtime: fs.statSync(path.join(paths.backupsDir(), f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const f of backupFiles.slice(10)) {
      try { fs.unlinkSync(path.join(paths.backupsDir(), f.name)); } catch { /* already gone */ }
    }

    core.atomicWriteFileSync(masteryPath, JSON.stringify(snapshot, null, 2));
  });

  core.output({
    recomputed: true,
    events_consumed: events.length,
    problems: Object.keys(problems).length,
    patterns: Object.keys(patternsOut).length,
    backup,
  }, raw);
}

module.exports = {
  cmdStateAppend,
  cmdStateRead,
  cmdStateRecompute,
  EVENT_TYPES,
  OUTCOME_TYPES,
  readEvents,
  readAllEvents,
  isFollowupEvent,
  FOLLOWUP_STAMPED_TYPES,
  appendEvent,
  // Exported so the two replay paths (replayProblem above, cmdStateRecompute) can be
  // asserted equal mechanically — see the block comment above foldProblemEvent.
  foldProblemEvent,
  emptyProblemAcc,
  // Exported so bin/lib/frontmatter.cjs and bin/lib/knowledge.cjs can derive a single
  // slug's last_outcome/last_max_hint_depth/last_verdict without re-deriving the fold.
  replayProblem,
  // Exported individually for direct unit-testing, same precedent as foldProblemEvent above.
  performanceValue,
  recallPerformanceValue,
  ewmaUpdate,
  scoreToBand,
  stalenessDecay,
  applyInterviewCap,
  selectionWeight,
  weightedRandomPick,
  // Exported individually for direct unit-testing, same precedent as foldProblemEvent above.
  sessionStats,
  // Exported alongside sessionStats so cost.cjs's cost join can share one definition
  // of active time rather than a second one.
  sessionActiveMinutes,
};
