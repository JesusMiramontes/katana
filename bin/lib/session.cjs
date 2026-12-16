/**
 * Session — checkpoint/resume state machine over state/session/current.json,
 * plus the init-session context bootstrap.
 *
 * Compaction safety is satisfied by omission: Katana never persists session state from a
 * SessionEnd hook. SessionEnd hooks share a 1.5 second total budget across all
 * hooks, cannot block, and have their output discarded — using one here would be
 * silent data loss by design. Every write in this module happens at an explicit
 * transition inside the workflow (checkpoint / complete-step / archive), which is
 * durable even if the session (or the whole process) is killed immediately after.
 */

const fs = require('fs');
const path = require('path');
const core = require('./core.cjs');
const paths = require('./paths.cjs');

// ─── Enums ──────────────────────────────────────────────────────────────────────

// The drill sits after `S3_MODE`, not after `S2_PRESENT`, for two reasons that both reduce to
// the guard above. First, the drill must size itself from the selected mode (`quiz` asks 3-4
// MCQs, every other mode asks one), and a step that runs before `S3_MODE` cannot
// know the mode. Second, if the drill were indexed before `S4_SCAFFOLD` *and* re-entered from
// `S4_SCAFFOLD` to get the longer form, the incoming index would be lower than the recorded one,
// so the guard would silently discard the `--state` while the union merge still added `drilled`
// to `completed_steps` — a `/clear` mid-drill would then resume at `S4_SCAFFOLD` with `drilled`
// already set and the drill skipped, breaking the resume guarantee. Positioned here the
// drill is entered exactly once, from `S3_MODE`'s exit, and there is no backward transition to
// discard.
const STATES = Object.freeze([
  'S0_INIT', 'S1_SELECT', 'S2_PRESENT', 'S3_MODE', 'S3Q_DRILL', 'S4_SCAFFOLD', 'S4T_TEACH',
  'S5_ATTEMPT', 'S6_HINT', 'S7_VERIFY', 'S8_REVIEW', 'S9_LECTURE',
  'S10_RECALL', 'S11_ANKI', // accepted now (schema stability), not written by every workflow
  // Review mode only: the blind old-vs-new comparison. Indexed after S11_ANKI and before
  // S12_RECORD so the forward-only guard accepts it from S10_RECALL and accepts S12 after it.
  'S11R_COMPARE',
  'S12_RECORD', 'S13_NEXT',
]);

// A session's flow is set once, by `review start` / `followup start` (or implicitly
// `session` for a plain /katana-session), and is never changed by a checkpoint. Carrying it
// on disk is what lets a /clear resume the right workflow without a prompt flag.
const FLOWS = Object.freeze(['session', 'review', 'followup']);

const COMPLETED_STEP_TOKENS = Object.freeze([
  'session_started', 'problem_selected', 'presented', 'drilled', 'mode_selected', 'scaffolded',
  'taught', 'test_run', 'review_recorded', 'lecture_written', 'textbook_merged',
  'recall_quizzed', 'attempt_finished', 'committed',
  // Review mode and follow-ups.
  'review_compared', 'followup_offered', 'followup_recorded',
]);

// The per-attempt tokens cleared by hint reset — kept here since session.cjs owns
// completed_steps and hints.cjs calls back into it. `textbook_merged` is per-attempt because
// otherwise a re-attempt would never deepen the textbook at all; that is only safe
// because `katana-tools textbook merge` upserts by the `### <Problem Title>` heading, so a
// second merge updates that problem's own block rather than duplicating it. `recall_quizzed` is
// per-attempt for the same reason — each re-attempt earns its own post-lecture recall check.
// `drilled` is NOT per-attempt — the drill's answer is revealed at `S9_LECTURE`, so re-asking it
// after a re-attempt tests memory of the answer, not discrimination.
const PER_ATTEMPT_STEPS = Object.freeze([
  'scaffolded', 'taught', 'test_run', 'review_recorded', 'lecture_written', 'textbook_merged',
  'recall_quizzed', 'attempt_finished', 'review_compared',
]);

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

function parseMultiwordArg(args, flag) {
  const idx = args.indexOf(`--${flag}`);
  if (idx === -1) return null;
  const tokens = [];
  for (let i = idx + 1; i < args.length; i++) {
    if (args[i].startsWith('--')) break;
    tokens.push(args[i]);
  }
  return tokens.length > 0 ? tokens.join(' ') : null;
}

function currentJsonPath() {
  return path.join(paths.sessionDir(), 'current.json');
}

function continueHerePath() {
  return path.join(paths.sessionDir(), 'CONTINUE-HERE.md');
}

// ─── Rendering CONTINUE-HERE.md ────────────────────────────────────────────────

function flowLabel(cur) {
  if (cur.flow === 'review') return 'REVIEW (re-solve from a fresh file; resume with /katana-review). ';
  if (cur.flow === 'followup') {
    return `FOLLOW-UP ${cur.variant || '(variation not chosen yet)'} (resume with /katana-followup). `;
  }
  return '';
}

function renderContinueHere(cur) {
  const fm = [
    '---',
    `problem: ${cur.problem || ''}`,
    `state: ${cur.state || ''}`,
    `mode: ${cur.mode || ''}`,
    `quick: ${cur.quick === true}`,
    `hint_ceiling: ${cur.hint_ceiling}`,
    `completed_steps: [${(cur.completed_steps || []).join(', ')}]`,
    `session: ${cur.session}`,
    `flow: ${cur.flow || 'session'}`,
    ...(cur.variant ? [`variant: ${cur.variant}`] : []),
    ...(cur.review_of ? [`review_of: ${cur.review_of}`] : []),
    `last_updated: ${cur.updated}`,
    '---',
  ].join('\n');

  const lastTestStr = cur.last_test
    ? `verdict ${cur.last_test.verdict || ''}, ${cur.last_test.tests ?? '?'} tests, ${cur.last_test.failures ?? '?'} failures`
    : 'no test run recorded yet';

  const body = [
    '<current_state>',
    `${flowLabel(cur)}Problem ${cur.problem} is at ${cur.state}, mode ${cur.mode || '(unset)'}${cur.quick === true ? ' (quick)' : ''}, hint ceiling rung ${cur.hint_ceiling}.`,
    '</current_state>',
    '',
    '<completed_work>',
    (cur.completed_steps || []).length > 0
      ? (cur.completed_steps || []).map((s) => `- ${s}`).join('\n')
      : '- (nothing completed yet)',
    '</completed_work>',
    '',
    '<remaining_work>',
    `Continue from ${cur.state}. Last test run: ${lastTestStr}.`,
    '</remaining_work>',
    '',
    '<decisions_made>',
    cur.mode_reason ? `- Mode ${cur.mode} chosen because: ${cur.mode_reason}` : '- (none recorded)',
    '</decisions_made>',
    '',
    '<blockers>',
    '- (none recorded)',
    '</blockers>',
    '',
    '<context>',
    `Session ${cur.session}, attempt ${cur.attempt_no}, started ${cur.started}.`,
    '</context>',
    '',
    '<next_action>',
    cur.next_action || `Run \`katana-tools session resume\` and continue from ${cur.state}.`,
    '</next_action>',
  ].join('\n');

  return fm + '\n\n' + body + '\n';
}

// ─── session checkpoint ─────────────────────────────────────────────────────────

function cmdSessionCheckpoint(args, raw) {
  const { state, problem, mode, completed, next, patterns, 'last-test': lastTest, files, quick,
    'followup-answer': followupAnswer } =
    parseNamedArgs(args, ['state', 'problem', 'mode', 'completed', 'patterns', 'last-test', 'files', 'quick',
      'followup-answer']);
  if (followupAnswer !== null && followupAnswer !== 'yes' && followupAnswer !== 'no') {
    core.error('session checkpoint --followup-answer takes yes or no');
  }
  const nextMultiword = parseMultiwordArg(args, 'next');

  if (state !== null) {
    core.assertEnum(state, STATES, 'state');
  }
  if (problem !== null) {
    core.assertSlug(problem, 'problem slug');
  }

  // --quick is a value flag, not a presence flag, so an override *out* of
  // quick mode can clear it — same reasoning as --mode. Only the
  // literal strings "true"/"false" are accepted; anything else
  // exits non-zero rather than silently merging a truthy string.
  let quickBool = null;
  if (quick !== null) {
    if (quick !== 'true' && quick !== 'false') {
      core.error('session checkpoint --quick takes true or false');
    }
    quickBool = quick === 'true';
  }

  let completedTokens = [];
  if (completed !== null) {
    completedTokens = completed.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
    for (const t of completedTokens) {
      core.assertEnum(t, COMPLETED_STEP_TOKENS, 'completed step');
    }
  }

  let patternList = null;
  if (patterns !== null) {
    patternList = patterns.split(',').map((p) => p.trim()).filter((p) => p.length > 0);
    for (const p of patternList) core.assertSlug(p, 'pattern');
  }

  let lastTestObj = null;
  if (lastTest !== null) {
    try {
      lastTestObj = JSON.parse(lastTest);
    } catch (err) {
      core.error('--last-test must be valid JSON: ' + err.message);
    }
  }

  let filesObj = null;
  if (files !== null) {
    try {
      filesObj = JSON.parse(files);
    } catch (err) {
      core.error('--files must be valid JSON: ' + err.message);
    }
    if (filesObj === null || typeof filesObj !== 'object' || Array.isArray(filesObj)) {
      core.error('--files must parse to a plain object');
    }
    for (const k of Object.keys(filesObj)) {
      if (k !== 'solution' && k !== 'test') {
        core.error('--files may only contain keys "solution" and "test" (got: ' + k + ')');
      }
    }
  }

  paths.ensureStateTree();

  let result = {};
  core.withStateLock(paths.stateDir(), () => {
    const existing = core.readJson(currentJsonPath(), null);
    const now = new Date().toISOString();

    let cur;
    if (existing) {
      cur = { ...existing };
    } else {
      // New-session branch: initialise exactly these fields.
      const yyyy = new Date().getUTCFullYear();
      const mm = String(new Date().getUTCMonth() + 1).padStart(2, '0');
      const dd = String(new Date().getUTCDate()).padStart(2, '0');
      const hh = String(new Date().getUTCHours()).padStart(2, '0');
      const min = String(new Date().getUTCMinutes()).padStart(2, '0');
      cur = {
        session: `s-${yyyy}${mm}${dd}-${hh}${min}`,
        started: now,
        attempt_no: 1,
        hint_ceiling: 1,
        rung_raised_at: now, // the left edge of the hint gate's disk-evidence window
        completed_steps: [],
        files: {},
      };
    }

    if (state !== null) {
      // State transitions are monotonic forward only: a checkpoint naming an
      // earlier state than the one already recorded is not a regression (the
      // teaching loop's S-machine only moves forward within an attempt; a real
      // backward move — e.g. a failed verify sending the flow back to
      // S5_ATTEMPT — happens via hint/attempt-loop events, not via session
      // checkpoint re-stating an earlier S-token). Ignoring a stale/earlier
      // --state keeps resume honest about the furthest point actually reached.
      const existingIdx = cur.state ? STATES.indexOf(cur.state) : -1;
      const incomingIdx = STATES.indexOf(state);
      if (incomingIdx >= existingIdx) {
        cur.state = state;
      }
    }
    if (problem !== null && cur.problem && problem !== cur.problem && cur.flow && cur.flow !== 'session') {
      core.error(`this ${cur.flow} run is for ${cur.problem}; it cannot be re-pointed at ${problem}`);
    }
    if (problem !== null) cur.problem = problem;
    if (followupAnswer !== null) cur.followup_answer = followupAnswer;
    if (mode !== null) cur.mode = mode;
    if (quickBool !== null) cur.quick = quickBool;
    if (patternList !== null) cur.patterns = patternList;
    if (lastTestObj !== null) cur.last_test = lastTestObj;
    if (nextMultiword !== null) cur.next_action = nextMultiword;
    if (filesObj !== null) {
      // --files is the only writer of current.json.files; merge, never replace.
      cur.files = { ...(cur.files || {}), ...filesObj };
    }
    if (!cur.files) cur.files = {};

    // The hint gate counts any solution-file write after rung_raised_at as attempt evidence.
    // The scaffold (and the review/follow-up prepare verbs) write that file themselves, so
    // the moment `scaffolded` is newly recorded the window restarts: a CLI write is never
    // the user's attempt.
    const newlyScaffolded = completedTokens.includes('scaffolded')
      && !(cur.completed_steps || []).includes('scaffolded');
    if (newlyScaffolded) cur.rung_raised_at = now;

    if (completedTokens.length > 0) {
      const union = new Set([...(cur.completed_steps || []), ...completedTokens]);
      cur.completed_steps = Array.from(union);
    } else if (!cur.completed_steps) {
      cur.completed_steps = [];
    }

    cur.updated = now;

    core.atomicWriteFileSync(currentJsonPath(), JSON.stringify(cur, null, 2));
    core.atomicWriteFileSync(continueHerePath(), renderContinueHere(cur));

    result = {
      checkpointed: true,
      state: cur.state,
      problem: cur.problem,
      hint_ceiling: cur.hint_ceiling,
      completed_steps: cur.completed_steps,
    };
  });

  core.output(result, raw);
}

// ─── flow start (used by `review start` / `followup start`) ─────────────────────

function newSessionId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `s-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
}

/**
 * Mint current.json for a review or follow-up run, with `flow` set from the first moment,
 * and append `session_started` under the same lock so the event and the file share one
 * session id. Idempotent: the same flow+problem already in progress returns it unchanged
 * (resumed: true). Any other in-progress run is refused, naming it.
 */
function startFlow(flow, problem, patternsList) {
  core.assertEnum(flow, FLOWS, 'flow');
  core.assertSlug(problem, 'problem slug');
  paths.ensureStateTree();
  let result = {};
  core.withStateLock(paths.stateDir(), () => {
    const existing = core.readJson(currentJsonPath(), null);
    if (existing) {
      const exFlow = existing.flow || 'session';
      if (exFlow === flow && existing.problem === problem) {
        result = { started: false, resumed: true, session: existing.session, flow, problem, state: existing.state };
        return;
      }
      core.error(
        `a ${exFlow} run for ${existing.problem} is in progress at ${existing.state}; finish it first ` +
        `(${exFlow === 'review' ? '/katana-review' : exFlow === 'followup' ? '/katana-followup' : '/katana-session'})`
      );
    }
    const now = new Date().toISOString();
    const cur = {
      session: newSessionId(),
      started: now,
      attempt_no: 1,
      hint_ceiling: 1,
      rung_raised_at: now,
      completed_steps: ['session_started'],
      files: {},
      flow,
      problem,
      patterns: patternsList || [],
      state: 'S0_INIT',
      updated: now,
    };
    core.atomicWriteFileSync(currentJsonPath(), JSON.stringify(cur, null, 2));
    core.atomicWriteFileSync(continueHerePath(), renderContinueHere(cur));
    const state = require('./state.cjs');
    state.appendEvent({ type: 'session_started', problem: null, patterns: null, json: null });
    result = { started: true, resumed: false, session: cur.session, flow, problem, state: cur.state };
  });
  return result;
}

/** Merge fields into current.json under the state lock. Returns the merged object. */
function mergeCurrent(fields, expect = {}) {
  let merged = null;
  core.withStateLock(paths.stateDir(), () => {
    const cur = core.readJson(currentJsonPath(), null);
    if (!cur) core.error('no run in progress (current.json is missing)');
    for (const [k, v] of Object.entries(expect)) {
      if ((cur[k] || null) !== v) core.error(`current run has ${k}=${cur[k] || null}, expected ${v}`);
    }
    merged = { ...cur, ...fields, updated: new Date().toISOString() };
    core.atomicWriteFileSync(currentJsonPath(), JSON.stringify(merged, null, 2));
    core.atomicWriteFileSync(continueHerePath(), renderContinueHere(merged));
  });
  return merged;
}

function readCurrent() {
  return core.readJson(currentJsonPath(), null);
}

// ─── session complete-step ──────────────────────────────────────────────────────

function cmdSessionCompleteStep(args, raw) {
  const { problem, step } = parseNamedArgs(args, ['problem', 'step']);
  core.assertSlug(problem, 'problem slug');
  core.assertEnum(step, COMPLETED_STEP_TOKENS, 'step');

  // Re-use checkpoint's union + render logic directly.
  cmdSessionCheckpoint(['--problem', problem, '--completed', step], true);

  const cur = core.readJson(currentJsonPath(), null);
  core.output({ completed_steps: cur ? cur.completed_steps : [step] }, raw);
}

// ─── session resume ──────────────────────────────────────────────────────────────

function buildResumeBrief() {
  const cur = core.readJson(currentJsonPath(), null);
  if (!cur) return { resume: false };

  const testSummary = cur.last_test
    ? `last run ${cur.last_test.tests ?? '?'} tests (${cur.last_test.failures ?? '?'} failing)`
    : 'no test run yet';
  const stepsSummary = (cur.completed_steps || []).join(', ') || '(none)';

  const announce = flowLabel(cur) +
    `Resuming ${cur.problem} at ${cur.state} — mode ${cur.mode || '(unset)'}${cur.quick === true ? ' (quick mode)' : ''}, ` +
    `hint ceiling rung ${cur.hint_ceiling}, ${testSummary}. ` +
    `Steps already done: ${stepsSummary}.`;

  return {
    resume: true,
    problem: cur.problem,
    patterns: cur.patterns || [],
    state: cur.state,
    mode: cur.mode,
    quick: cur.quick === true,
    mode_reason: cur.mode_reason,
    hint_ceiling: cur.hint_ceiling,
    attempt_no: cur.attempt_no,
    completed_steps: cur.completed_steps || [],
    last_test: cur.last_test || null,
    files: cur.files || {},
    next_action: cur.next_action,
    flow: cur.flow || 'session',
    variant: cur.variant || null,
    review_of: cur.review_of || null,
    review_baseline: cur.review_baseline || null,
    followup: cur.followup || null,
    variant_record: cur.variant_record || null,
    followup_answer: cur.followup_answer || null,
    announce,
  };
}

function cmdSessionResume(raw) {
  // Never deletes anything — that is archive's job.
  core.output(buildResumeBrief(), raw);
}

// ─── session archive ──────────────────────────────────────────────────────────────

function cmdSessionArchive(raw) {
  let result = {};
  core.withStateLock(paths.stateDir(), () => {
    const cur = core.readJson(currentJsonPath(), null);
    if (!cur) {
      result = { archived: false };
      return;
    }

    fs.mkdirSync(paths.sessionsDir(), { recursive: true });
    const archivePath = path.join(paths.sessionsDir(), `${cur.session}.json`);
    core.atomicWriteFileSync(archivePath, JSON.stringify(cur, null, 2));

    try { fs.unlinkSync(currentJsonPath()); } catch { /* already gone */ }
    try { fs.unlinkSync(continueHerePath()); } catch { /* already gone */ }

    result = { archived: true, session: cur.session };
  });
  core.output(result, raw);
}

// ─── init session ──────────────────────────────────────────────────────────────

function cmdInitSession(args, raw) {
  const ref = parseMultiwordArg(args, 'ref');

  const resumeBrief = buildResumeBrief();

  let catalog = null;
  try {
    const catalogLib = require('./catalog.cjs');
    if (ref && catalogLib.cmdCatalogQuery) {
      // Query internals are expected to return a record rather than call output()
      // directly in a future revision; for now, plan 03 may not have landed, so
      // this stays defensively null until catalog.cjs exists with a callable API.
      catalog = null;
    }
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err;
    catalog = null;
  }

  let patternHistory = {};
  try {
    const state = require('./state.cjs');
    const events = state.readEvents();
    // Minimal inline projection mirroring state read --patterns, without
    // depending on a built mastery.json snapshot.
    const snapshotPath = paths.masteryPath();
    const snapshot = core.readJson(snapshotPath, null);
    if (snapshot && snapshot.patterns) {
      for (const [pattern, data] of Object.entries(snapshot.patterns)) {
        patternHistory[pattern] = {
          problems_seen: data.problems_seen,
          problems_solved_unaided: data.problems_solved_unaided,
          avg_hint_depth: data.avg_hint_depth,
          last_touched: data.last_touched,
        };
      }
    }
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err;
    patternHistory = {};
  }

  const result = {
    ref,
    resume: resumeBrief,
    catalog,
    pattern_history: patternHistory,
    paths: {
      data_repo: paths.dataRepo(),
      solution_root: paths.practiceDir(),
      test_root: paths.practiceDir(),
      note_dir: paths.knowledgeDir(),
      pom: paths.pomPath(),
      scratch: paths.scratchDir(),
    },
    java_target: paths.javaTarget(),
  };

  // Returns paths only, plus small fields — never file contents — to minimize
  // orchestrator context (copied intent from GSD's init-session comment).
  core.output(result, raw);
}

module.exports = {
  cmdInitSession,
  cmdSessionResume,
  cmdSessionCheckpoint,
  cmdSessionCompleteStep,
  cmdSessionArchive,
  STATES,
  FLOWS,
  startFlow,
  mergeCurrent,
  readCurrent,
  COMPLETED_STEP_TOKENS,
  PER_ATTEMPT_STEPS,
  // Exported so hints.cjs can re-render CONTINUE-HERE.md from inside its own
  // withStateLock region without nesting a second lock acquisition through
  // cmdSessionCheckpoint (which takes paths.stateDir()'s lock itself).
  renderContinueHere,
  currentJsonPath,
  continueHerePath,
};
