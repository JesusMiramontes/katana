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

// ─── state read ────────────────────────────────────────────────────────────────

function replayProblem(events, slug) {
  const relevant = events.filter((e) => e.problem === slug);
  if (relevant.length === 0) return null;

  let title = null;
  let patternsSeen = new Set();
  let attempts = 0;
  let firstAttempt = null;
  let lastAttempt = null;
  let bestOutcome = null;
  let minHintDepth = null;
  let lastHintDepth = null;
  let note = null;

  const outcomeRank = { abandoned: 0, revealed: 1, solved_with_hints: 2, solved_unaided: 3 };

  for (const e of relevant) {
    if (e.patterns) for (const p of e.patterns) patternsSeen.add(p);
    if (e.event === 'hint_used' && !e.gated) {
      lastHintDepth = e.rung;
      minHintDepth = minHintDepth === null ? e.rung : Math.min(minHintDepth, e.rung);
    }
    if (e.event === 'attempt_finished') {
      attempts += 1;
      if (!firstAttempt) firstAttempt = e.ts;
      lastAttempt = e.ts;
      if (bestOutcome === null || (outcomeRank[e.outcome] ?? -1) > (outcomeRank[bestOutcome] ?? -1)) {
        bestOutcome = e.outcome;
      }
    }
    if (e.event === 'lecture_written' && e.note_path) {
      note = e.note_path;
    }
  }

  return {
    title,
    patterns: Array.from(patternsSeen),
    attempts,
    first_attempt: firstAttempt,
    last_attempt: lastAttempt,
    best_outcome: bestOutcome,
    min_hint_depth: minHintDepth,
    last_hint_depth: lastHintDepth,
    note,
  };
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
    core.output(replayed || {
      title: null, patterns: [], attempts: 0, first_attempt: null, last_attempt: null,
      best_outcome: null, min_hint_depth: null, last_hint_depth: null, note: null,
    }, raw);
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

  const outcomeRank = { abandoned: 0, revealed: 1, solved_with_hints: 2, solved_unaided: 3 };

  for (const e of events) {
    if (e.problem) {
      if (!problems[e.problem]) {
        problems[e.problem] = {
          title: null,
          patterns: [],
          attempts: 0,
          first_attempt: null,
          last_attempt: null,
          best_outcome: null,
          min_hint_depth: null,
          last_hint_depth: null,
          note: null,
        };
      }
      const p = problems[e.problem];
      if (e.patterns) {
        for (const pat of e.patterns) {
          if (!p.patterns.includes(pat)) p.patterns.push(pat);
        }
      }
      if (e.event === 'hint_used' && !e.gated) {
        p.last_hint_depth = e.rung;
        p.min_hint_depth = p.min_hint_depth === null ? e.rung : Math.min(p.min_hint_depth, e.rung);
      }
      if (e.event === 'attempt_finished') {
        p.attempts += 1;
        if (!p.first_attempt) p.first_attempt = e.ts;
        p.last_attempt = e.ts;
        if (p.best_outcome === null || (outcomeRank[e.outcome] ?? -1) > (outcomeRank[p.best_outcome] ?? -1)) {
          p.best_outcome = e.outcome;
        }
      }
      if (e.event === 'lecture_written' && e.note_path) {
        p.note = e.note_path;
      }
    }

    if (e.patterns) {
      for (const pat of e.patterns) {
        if (!patterns[pat]) {
          patterns[pat] = {
            problems_seen: new Set(),
            problems_solved_unaided: new Set(),
            hint_depths: [],
            last_touched: null,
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
    patternsOut[pat] = {
      problems_seen: pt.problems_seen.size,
      problems_solved_unaided: pt.problems_solved_unaided.size,
      avg_hint_depth: avgHintDepth,
      last_touched: pt.last_touched,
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
};
