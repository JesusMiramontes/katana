/**
 * Hints — the on-disk rung ceiling with the mechanical disk-evidence gate.
 *
 * The hint gate requires the rung N+1 unlock to
 * be checked by the script, not trusted from a prompt — prohibition-phrased
 * instructions decay from 73% compliance at turn 5 to 33% at turn 16 (Pitfall 1),
 * and sessions run 30-80 turns. The gate lives here so it cannot be talked around.
 */

const fs = require('fs');
const core = require('./core.cjs');
const paths = require('./paths.cjs');

// ─── The five rungs — single source of truth ─────────────────────────

const RUNGS = Object.freeze([
  { n: 1, id: 'leading-question', label: 'a leading question that redirects attention and names nothing' },
  { n: 2, id: 'name-the-pattern', label: 'name the technique or data structure, with no approach' },
  { n: 3, id: 'sketch-the-approach', label: 'state the invariant and the shape of the loop, prose only' },
  { n: 4, id: 'pseudocode', label: 'step-by-step pseudocode, no Java' },
  { n: 5, id: 'code', label: 'working Java with an explanation' },
]);

// ─── Arg parsing ───────────────────────────────────────────────────────────────

function parseNamedArgs(args, valueFlags, booleanFlags = []) {
  const result = {};
  for (const flag of valueFlags) {
    const idx = args.indexOf(`--${flag}`);
    result[flag] = idx !== -1 && args[idx + 1] !== undefined && !args[idx + 1].startsWith('--')
      ? args[idx + 1]
      : null;
  }
  for (const flag of booleanFlags) {
    result[flag] = args.includes(`--${flag}`);
  }
  return result;
}

// ─── Current session lookup ────────────────────────────────────────────────────

const path = require('path');

function loadCurrentForProblem(problem) {
  const currentPath = path.join(paths.sessionDir(), 'current.json');
  const cur = core.readJson(currentPath, null);
  if (!cur || cur.problem !== problem) {
    core.error(`No active session for ${problem} — run \`session checkpoint\` first`);
  }
  return cur;
}

function safeDate(value, fallback) {
  if (value) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  if (fallback) {
    const parsedFallback = Date.parse(fallback);
    if (!Number.isNaN(parsedFallback)) return parsedFallback;
  }
  return 0; // epoch 0 — defensive floor so a NaN comparison never silently wedges the gate
}

/**
 * rung_raised_at is initialised at mint by cmdSessionCheckpoint, so in practice
 * it is always present. Defensively, treat a missing or unparseable
 * rung_raised_at as current.json.started (and, if that is somehow missing too,
 * as epoch 0) rather than comparing against undefined — a NaN comparison
 * silently makes every evidence check false, wedging the ceiling at rung 1
 * forever instead of failing loudly.
 */
// In-session readers look only at events of the same run kind: a follow-up sees its own
// variant's events, a normal session sees only events with no variant at all.
function sameVariant(e, cur) {
  return (e.variant || null) === ((cur && cur.variant) || null);
}

function effectiveRungRaisedAtMs(cur) {
  return safeDate(cur.rung_raised_at, cur.started);
}

// ─── The gate: disk evidence since rung_raised_at ──────────────────────────────

function findEvidence(cur, rungRaisedAtMs) {
  // Evidence kind 1: a test_run event for this problem with ts > rung_raised_at.
  const state = require('./state.cjs');
  const events = state.readAllEvents().filter((e) => sameVariant(e, cur));
  const testRuns = events.filter((e) => e.event === 'test_run' && e.problem === cur.problem);
  for (let i = testRuns.length - 1; i >= 0; i--) {
    const e = testRuns[i];
    const ts = Date.parse(e.ts);
    if (!Number.isNaN(ts) && ts > rungRaisedAtMs) {
      return { kind: 'test_run', at: e.ts };
    }
  }

  // Evidence kind 2: the solution file's mtime is newer than rung_raised_at.
  const solutionPath = cur.files && cur.files.solution;
  if (solutionPath && fs.existsSync(solutionPath)) {
    const stat = fs.statSync(solutionPath);
    if (stat.mtimeMs > rungRaisedAtMs) {
      return { kind: 'solution_mtime', at: new Date(stat.mtimeMs).toISOString() };
    }
  }

  return null;
}

function followupTestSuffix(cur) {
  if (!cur || cur.flow !== 'followup' || !cur.variant) return '';
  const id = String(cur.variant).split('--').slice(1).join('--');
  return id ? ` --followup ${id}` : '';
}

function formatTime(ms) {
  return new Date(ms).toISOString().slice(11, 16);
}

function evaluateCanRaise(cur) {
  const ceiling = cur.hint_ceiling;
  if (ceiling >= 5) {
    return {
      allowed: false,
      ceiling,
      reason: 'Already at rung 5 (code) — there is nothing above it.',
      evidence: null,
    };
  }

  const rungRaisedAtMs = effectiveRungRaisedAtMs(cur);
  const evidence = findEvidence(cur, rungRaisedAtMs);

  if (evidence) {
    return { allowed: true, ceiling, reason: null, evidence };
  }

  return {
    allowed: false,
    ceiling,
    reason:
      `No attempt recorded since rung ${ceiling} was granted at ${formatTime(rungRaisedAtMs)} — ` +
      `modify the solution file or run \`katana-tools test ${cur.problem}${followupTestSuffix(cur)}\`, then ask again.`,
    evidence: null,
  };
}

// ─── hint show ──────────────────────────────────────────────────────────────────

function cmdHintShow(args, raw) {
  const { problem } = parseNamedArgs(args, ['problem']);
  core.assertSlug(problem, 'problem slug');
  const cur = loadCurrentForProblem(problem);

  const state = require('./state.cjs');
  const events = state.readAllEvents().filter((e) => sameVariant(e, cur));
  const rungsUsed = events
    .filter((e) => e.event === 'hint_used' && e.problem === problem && !e.gated)
    .map((e) => e.rung);

  const ceiling = cur.hint_ceiling;
  const rung = RUNGS[ceiling - 1];

  core.output({
    problem,
    attempt_no: cur.attempt_no,
    ceiling,
    rung,
    rungs_used: rungsUsed,
    rung_raised_at: cur.rung_raised_at,
    next_rung: RUNGS[ceiling] || null,
    declaration: `Rung ${rung.n} — ${rung.label}.`,
  }, raw);
}

// ─── hint can-raise (the gate) ──────────────────────────────────────────────────

function cmdHintCanRaise(args, raw) {
  const { problem } = parseNamedArgs(args, ['problem']);
  core.assertSlug(problem, 'problem slug');
  const cur = loadCurrentForProblem(problem);

  const result = evaluateCanRaise(cur);

  if (!result.allowed) {
    // Only cmdHintCanRaise appends the gated variant — cmdHintRaise's internal
    // re-check appends nothing on refusal, so one user ask produces one record.
    const state = require('./state.cjs');
    const json = JSON.stringify({
      rung: result.ceiling,
      requested: true,
      gated: true,
      reason: result.reason,
    });
    state.appendEvent({ type: 'hint_used', problem, patterns: null, json });
  }

  core.output({
    allowed: result.allowed,
    ceiling: result.ceiling,
    reason: result.reason,
    evidence: result.evidence,
  }, raw);
}

// ─── hint raise ──────────────────────────────────────────────────────────────────

function cmdHintRaise(args, raw) {
  const { problem, to } = parseNamedArgs(args, ['problem', 'to']);
  const { jump } = parseNamedArgs(args, [], ['jump']);
  core.assertSlug(problem, 'problem slug');
  const cur = loadCurrentForProblem(problem);

  // Never trust a caller-supplied "it's fine" — re-run the gate internally.
  const gate = evaluateCanRaise(cur);
  if (!gate.allowed) {
    core.error(gate.reason);
  }

  const ceiling = cur.hint_ceiling;
  const target = to !== null ? parseInt(to, 10) : ceiling + 1;

  if (Number.isNaN(target) || target < 1 || target > 5) {
    core.error('--to must be an integer between 1 and 5');
  }

  let jumped = false;
  let skipped = [];
  if (target > ceiling + 1) {
    if (!jump) {
      const skippedList = [];
      for (let r = ceiling + 1; r < target; r++) skippedList.push(r);
      core.error(
        `Raising from ${ceiling} to ${target} skips rung(s) ${skippedList.join(', ')}. The tutor must ` +
        `get one explicit confirmation from the user and then pass --jump.`
      );
    }
    jumped = true;
    for (let r = ceiling + 1; r < target; r++) skipped.push(r);
  } else if (target <= ceiling) {
    core.error(`--to ${target} is not above the current ceiling ${ceiling}`);
  }

  let result = {};

  core.withStateLock(paths.stateDir(), () => {
    const session = require('./session.cjs');
    const now = new Date().toISOString();

    // Checkpoint the new ceiling + rung_raised_at directly (not via
    // session.cmdSessionCheckpoint, which takes this same lock itself).
    const currentPath = session.currentJsonPath();
    const freshCur = core.readJson(currentPath, cur);
    freshCur.hint_ceiling = target;
    freshCur.rung_raised_at = now;
    freshCur.updated = now;
    core.atomicWriteFileSync(currentPath, JSON.stringify(freshCur, null, 2));
    core.atomicWriteFileSync(session.continueHerePath(), session.renderContinueHere(freshCur));

    const state = require('./state.cjs');
    const payload = {
      rung: target,
      requested: true,
      evidence: gate.evidence,
      ...(jumped ? { jumped_from: ceiling, skipped } : {}),
    };
    state.appendEvent({ type: 'hint_used', problem, patterns: null, json: JSON.stringify(payload) });

    const rung = RUNGS[target - 1];
    result = {
      ceiling: target,
      rung,
      declaration: `Rung ${rung.n} — ${rung.label}.`,
      jumped,
      skipped,
    };
  });

  core.output(result, raw);
}

// ─── hint reset ──────────────────────────────────────────────────────────

function cmdHintReset(args, raw) {
  const { problem } = parseNamedArgs(args, ['problem']);
  core.assertSlug(problem, 'problem slug');
  const cur = loadCurrentForProblem(problem);

  let result = {};

  core.withStateLock(paths.stateDir(), () => {
    const session = require('./session.cjs');
    const currentPath = session.currentJsonPath();
    const freshCur = core.readJson(currentPath, cur);

    const now = new Date().toISOString();
    freshCur.attempt_no = (freshCur.attempt_no || 1) + 1;
    freshCur.hint_ceiling = 1;
    freshCur.rung_raised_at = now;
    freshCur.completed_steps = (freshCur.completed_steps || []).filter(
      (s) => !session.PER_ATTEMPT_STEPS.includes(s)
    );
    freshCur.updated = now;

    core.atomicWriteFileSync(currentPath, JSON.stringify(freshCur, null, 2));
    core.atomicWriteFileSync(session.continueHerePath(), session.renderContinueHere(freshCur));

    result = { attempt_no: freshCur.attempt_no, ceiling: 1, reset: true };
  });

  core.output(result, raw);
}

module.exports = {
  cmdHintShow,
  cmdHintCanRaise,
  cmdHintRaise,
  cmdHintReset,
  RUNGS,
};
