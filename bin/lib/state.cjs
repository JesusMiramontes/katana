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

// ─── Closed event vocabulary (MAST-03) ────────────────────────────────────────

const EVENT_TYPES = Object.freeze([
  'session_started',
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
]);

const ENVELOPE_KEYS = ['v', 'ts', 'session', 'seq', 'event'];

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
function readEvents() {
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
function appendEvent({ type, problem, patterns, json }) {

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
      if (ENVELOPE_KEYS.includes(k)) {
        core.error('payload may not override envelope key: ' + k);
      }
    }
    payload = parsed;
  }

  paths.ensureStateTree();

  // Session id: read current.json if present, else mint one.
  let session;
  const currentPath = path.join(paths.sessionDir(), 'current.json');
  const current = core.readJson(currentPath, null);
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
  const existing = readEvents().filter((e) => e.session === session);
  const seq = existing.length + 1;

  const record = {
    v: 1,
    ts: new Date().toISOString(),
    session,
    seq,
    event: type,
    ...(problem !== null ? { problem } : {}),
    ...(patternList.length > 0 ? { patterns: patternList } : {}),
    ...payload,
  };

  fs.appendFileSync(paths.eventsPath(), JSON.stringify(record) + '\n');

  return { appended: true, event: type, seq, session };
}

function cmdStateAppend(args, raw) {
  const { type, problem, patterns, json } = parseNamedArgs(args, ['type', 'problem', 'patterns', 'json']);
  const result = appendEvent({ type, problem, patterns, json });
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

// ─── Mastery engine constants (MAST-04..12, INT-05, Phase 3) ───────────────────

const K = 0.35; // EWMA responsiveness — MAST-04's "decaying weight" is intrinsic to this formula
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
    note: null,
    // quiz_* fields are deliberately NOT folded into best_outcome, min_hint_depth or
    // avg_hint_depth — MAST-12 requires "can solve" and "can recall" to stay separate
    // signals, and Phase 3's band computation reads the two groups independently.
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
  }

  if (e.event === 'lecture_written' && e.note_path) {
    acc.note = e.note_path;
  }

  if (e.event === 'quiz_graded') {
    // Missing asked/correct coerce to 0, missing free_recall/entry stay absent —
    // older events predate this payload shape and must not produce NaN (T-02-07).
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

// ─── Mastery engine pure functions (MAST-04..12, INT-05, Phase 3) ──────────────
//
// Exported individually for direct unit-testing, same precedent as foldProblemEvent above.
// None of these ever call core.error() — they operate on historical data and must always
// complete and produce a safe-defaulted value, even for a missing/malformed payload field.

function performanceValue(e) {
  if (e.outcome === 'solved_unaided') return 100;
  if (e.outcome === 'solved_with_hints') return Math.max(25, 100 - 15 * (e.max_hint_depth || 5));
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
  if (obsCount < 3) return 'attempted'; // MAST-06 floor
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

function cmdStateRead(args, raw) {
  const hasProblem = args.includes('--problem');
  const hasPatterns = args.includes('--patterns');
  const hasDue = args.includes('--due');

  if (!hasProblem && !hasPatterns && !hasDue) {
    core.error('Usage: katana-tools state read --problem <slug> | --patterns | --due');
  }

  if (hasDue) {
    core.output({ due: [], note: 'retry scheduling lands in Phase 3 (MAST-07)' }, raw);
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
        out[pattern] = {
          problems_seen: data.problems_seen,
          problems_solved_unaided: data.problems_solved_unaided,
          avg_hint_depth: data.avg_hint_depth,
          last_touched: data.last_touched,
        };
      }
      core.output(out, raw);
      return;
    }
    core.output({}, raw);
    return;
  }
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
    // quiz_accuracy is an internal aggregate, not a displayed number — MAST-05
    // forbids showing percentages to the user. Phase 3 consumes this to pick a band.
    const quizAccuracy = pt.quiz_asked > 0
      ? Math.round((pt.quiz_correct / pt.quiz_asked) * 100) / 100
      : null;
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
      mastery: null,
      band: null,
      _band_note: 'computed in Phase 3 (MAST-04/05)',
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
  readEvents,
  appendEvent,
  // Exported so the two replay paths (replayProblem above, cmdStateRecompute) can be
  // asserted equal mechanically — see the block comment above foldProblemEvent.
  foldProblemEvent,
  emptyProblemAcc,
  // Exported individually for direct unit-testing, same precedent as foldProblemEvent above.
  performanceValue,
  recallPerformanceValue,
  ewmaUpdate,
  scoreToBand,
  stalenessDecay,
  applyInterviewCap,
  selectionWeight,
  weightedRandomPick,
};
