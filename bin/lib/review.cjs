/**
 * Review mode — re-solve a problem you already completed, from a fresh file, through the
 * normal teaching loop, then compare the new solution with the old one blind.
 *
 * Verbs: list, suggest, start, prepare, blind-pair, restore.
 *
 * Nothing here deletes a solution. `prepare` moves the old file into
 * practice/archive/<slug>/ (as .java.txt so Maven never compiles it) and `restore` is a
 * swap that archives the newer file before bringing the older one back. Every
 * current.json write goes through session.cjs under the state lock.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const core = require('./core.cjs');
const paths = require('./paths.cjs');

const OUTCOME_RANK = { abandoned: 0, revealed: 1, solved_with_hints: 2, solved_unaided: 3 };
const SOLVED = new Set(['revealed', 'solved_with_hints', 'solved_unaided']);
const COOLDOWN_DAYS = 3;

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

function daysBetween(fromIso, now) {
  const t = Date.parse(fromIso);
  if (Number.isNaN(t)) return null;
  return Math.floor((now - t) / 86400000);
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/** Strip comments and blank lines and collapse whitespace, for stub and copy comparisons. */
function normaliseJava(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join('\n');
}

// ─── History projection ────────────────────────────────────────────────────────

/**
 * Resolve the problem of an event that predates per-event `problem` tagging. Only events
 * with no `problem` are ever resolved: from the single problem the same session's tagged
 * events name, else from a `scaffolded.fqcn` class that maps to exactly one catalog slug.
 * Anything ambiguous is left unresolved (and counted), never guessed.
 */
function buildLegacyResolver(events, records) {
  const scaffold = require('./scaffold.cjs');
  const classToSlug = new Map();
  for (const r of records) {
    const cls = scaffold.toClassName(r.slug);
    classToSlug.set(cls, classToSlug.has(cls) ? null : r.slug);
  }
  const bySession = new Map();
  for (const e of events) {
    if (!e.session) continue;
    if (!bySession.has(e.session)) bySession.set(e.session, { tagged: new Set(), fqcn: new Set() });
    const s = bySession.get(e.session);
    if (e.problem) s.tagged.add(e.problem);
    if (e.event === 'scaffolded' && e.fqcn) {
      const cls = String(e.fqcn).split('.').pop().replace(/Test$/, '');
      const slug = classToSlug.get(cls);
      if (slug) s.fqcn.add(slug);
    }
  }
  return function resolve(e) {
    if (e.problem) return e.problem;
    const s = bySession.get(e.session);
    if (!s) return null;
    if (s.tagged.size === 1) return Array.from(s.tagged)[0];
    if (s.tagged.size === 0 && s.fqcn.size === 1) return Array.from(s.fqcn)[0];
    return null;
  };
}

/**
 * One row per problem with at least one non-abandoned, non-follow-up attempt.
 * `before` (ISO timestamp) keeps only earlier events, to capture a review's baseline from
 * the history before the review started.
 */
function buildRows({ events, records, now = Date.now(), before = null }) {
  const state = require('./state.cjs');
  const recBySlug = new Map(records.map((r) => [r.slug, r]));
  const all = before ? events.filter((e) => String(e.ts) < before) : events;
  const main = all.filter((e) => !state.isFollowupEvent(e));
  const resolve = buildLegacyResolver(main, records);

  const rows = new Map();
  const row = (slug) => {
    if (!rows.has(slug)) {
      const rec = recBySlug.get(slug) || {};
      rows.set(slug, {
        slug,
        title: rec.title || slug,
        pattern: (rec.patterns && rec.patterns[0]) || null,
        times_solved: 0,
        last_solved_at: null,
        days_ago: null,
        last_outcome: null,
        last_max_hint_depth: null,
        last_verdict: null,
        last_dimensions: null,
        last_review: null,
        followup: { done: 0, declined: false, last_at: null },
      });
    }
    return rows.get(slug);
  };

  let skippedLegacy = 0;
  for (const e of main) {
    if (!['attempt_finished', 'review_recorded', 'review_compared', 'followup_finished'].includes(e.event)) continue;
    const slug = resolve(e);
    if (!slug) { skippedLegacy += 1; continue; }
    if (e.event === 'attempt_finished') {
      if (!SOLVED.has(e.outcome)) continue;
      const r = row(slug);
      r.times_solved += 1;
      if (!r.last_solved_at || e.ts >= r.last_solved_at) {
        r.last_solved_at = e.ts;
        r.last_outcome = e.outcome;
        r.last_max_hint_depth = e.max_hint_depth ?? null;
      }
      if (!r.pattern && e.patterns && e.patterns[0]) r.pattern = e.patterns[0];
    }
  }
  // Second pass: reviews and follow-ups only attach to problems that have a solve.
  for (const e of all) {
    if (!['review_recorded', 'review_compared', 'followup_finished'].includes(e.event)) continue;
    if (e.event !== 'followup_finished' && state.isFollowupEvent(e)) continue;
    const slug = e.problem || (state.isFollowupEvent(e) ? null : resolve(e));
    if (!slug || !rows.has(slug)) continue;
    const r = rows.get(slug);
    if (e.event === 'review_recorded') {
      r.last_verdict = e.verdict || r.last_verdict;
      if (e.dimensions) r.last_dimensions = e.dimensions;
    } else if (e.event === 'review_compared') {
      r.last_review = { at: e.ts, winner: e.winner || null, kept: e.kept || null };
    } else if (e.event === 'followup_finished') {
      if (e.outcome === 'declined') r.followup.declined = true;
      else if (SOLVED.has(e.outcome)) { r.followup.done += 1; r.followup.last_at = e.ts; }
    }
  }

  for (const r of rows.values()) {
    r.days_ago = r.last_solved_at ? daysBetween(r.last_solved_at, now) : null;
    r.followup_status = r.followup.done > 0 ? `done (${r.followup.done})` : (r.followup.declined ? 'declined' : 'never');
  }
  return { rows: Array.from(rows.values()), skipped_legacy: skippedLegacy };
}

function minDimension(d) {
  if (!d) return null;
  const vals = ['correctness', 'complexity', 'idiomatic_java'].map((k) => d[k]).filter((v) => typeof v === 'number');
  return vals.length ? Math.min(...vals) : null;
}

/** Weakest first. Ordinal only: the tuple is never collapsed into a displayed number. */
function compareGrade(a, b) {
  const oa = OUTCOME_RANK[a.last_outcome] ?? 0;
  const ob = OUTCOME_RANK[b.last_outcome] ?? 0;
  if (oa !== ob) return oa - ob;
  const ha = a.last_max_hint_depth ?? 0;
  const hb = b.last_max_hint_depth ?? 0;
  if (ha !== hb) return hb - ha;
  const da = minDimension(a.last_dimensions);
  const db = minDimension(b.last_dimensions);
  if (da !== db) {
    if (da === null) return 1;
    if (db === null) return -1;
    return da - db;
  }
  const va = a.last_verdict === 'PASS' ? 1 : 0;
  const vb = b.last_verdict === 'PASS' ? 1 : 0;
  if (va !== vb) return va - vb;
  return compareAge(a, b);
}

function compareAge(a, b) {
  return String(a.last_solved_at || '').localeCompare(String(b.last_solved_at || ''));
}

function patternOrder() {
  const cat = core.readJson(paths.catalogPatternsPath(), { patterns: {} });
  return Object.keys(cat.patterns || {});
}

function sortRows(rows, sort) {
  const out = rows.slice();
  if (sort === 'grade') out.sort(compareGrade);
  else if (sort === 'topic') {
    const order = patternOrder();
    const idx = (p) => { const i = order.indexOf(p); return i === -1 ? order.length : i; };
    out.sort((a, b) => (idx(a.pattern) - idx(b.pattern)) || compareAge(a, b));
  } else out.sort(compareAge);
  return out;
}

function gradeWords(r) {
  const parts = [String(r.last_outcome || 'unknown').replace(/_/g, ' ')];
  if (r.last_max_hint_depth) parts.push(`hint rung ${r.last_max_hint_depth}`);
  if (r.last_verdict) parts.push(r.last_verdict);
  const d = r.last_dimensions;
  parts.push(d ? `correctness ${d.correctness}/complexity ${d.complexity}/idiomatic ${d.idiomatic_java}` : 'levels not recorded');
  return parts.join(', ');
}

function loadHistory(opts = {}) {
  const state = require('./state.cjs');
  const catalog = require('./catalog.cjs');
  return buildRows({ events: state.readAllEvents(), records: catalog.allRecords(), ...opts });
}

function cmdReviewList(args, raw) {
  const { sort, pattern } = parseNamedArgs(args, ['sort', 'pattern']);
  const sortKey = sort || 'age';
  core.assertEnum(sortKey, ['age', 'grade', 'topic'], 'sort');
  if (pattern !== null) core.assertSlug(pattern, 'pattern');
  const { rows, skipped_legacy } = loadHistory();
  const filtered = pattern ? rows.filter((r) => r.pattern === pattern) : rows;
  const sorted = sortRows(filtered, sortKey).map((r) => ({ ...r, grade: gradeWords(r) }));
  core.output({ sort: sortKey, pattern: pattern || null, count: sorted.length, problems: sorted, skipped_legacy }, raw);
}

/** Deterministic: position in the grade sort + position in the age sort, older wins ties. */
function suggest(rows, now = Date.now()) {
  const eligible = rows.filter((r) => r.days_ago === null || r.days_ago >= COOLDOWN_DAYS);
  if (eligible.length === 0) return { suggestion: null, runners_up: [], reason: `everything was solved in the last ${COOLDOWN_DAYS} days` };
  const byGrade = sortRows(eligible, 'grade').map((r) => r.slug);
  const byAge = sortRows(eligible, 'age').map((r) => r.slug);
  const ranked = eligible
    .map((r) => ({ r, g: byGrade.indexOf(r.slug), a: byAge.indexOf(r.slug) }))
    .sort((x, y) => (x.g + x.a) - (y.g + y.a) || x.a - y.a);
  const top = ranked[0];
  const reason = top.a <= top.g
    ? `longest since you solved it (${top.r.days_ago} days ago)`
    : `your weakest result: ${gradeWords(top.r)}`;
  return {
    suggestion: { ...top.r, grade: gradeWords(top.r) },
    runners_up: ranked.slice(1, 3).map((x) => ({ slug: x.r.slug, title: x.r.title, grade: gradeWords(x.r), days_ago: x.r.days_ago })),
    reason,
  };
}

function cmdReviewSuggest(raw) {
  const { rows } = loadHistory();
  core.output(suggest(rows), raw);
}

// ─── start / prepare ───────────────────────────────────────────────────────────

function requireRecord(slug) {
  const catalog = require('./catalog.cjs');
  core.assertSlug(slug, 'problem slug');
  const record = catalog.findRecord(slug);
  if (!record) core.error('No catalog record for ' + slug);
  return record;
}

function cmdReviewStart(args, raw) {
  const { slug } = parseNamedArgs(args, ['slug']);
  const record = requireRecord(slug);
  const session = require('./session.cjs');
  const existing = session.readCurrent();
  if (!existing) {
    const { rows } = loadHistory();
    if (!rows.some((r) => r.slug === slug)) {
      core.error(`${slug} has no completed attempt to review; use /katana-session for a first solve`);
    }
  }
  const result = session.startFlow('review', slug, record.patterns || []);
  core.output(result, raw);
}

function archiveDir(slug) {
  return path.join(paths.practiceDir(), 'archive', slug);
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

function relToData(p) {
  return path.relative(paths.dataRepo(), p);
}

function absFromData(rel) {
  return path.isAbsolute(rel) ? rel : path.join(paths.dataRepo(), rel);
}

function baselineFor(slug, cur) {
  const { rows } = loadHistory({ before: cur.started });
  const r = rows.find((x) => x.slug === slug);
  if (!r) return null;
  return {
    outcome: r.last_outcome, max_hint_depth: r.last_max_hint_depth,
    verdict: r.last_verdict, dimensions: r.last_dimensions, solved_at: r.last_solved_at,
  };
}

/**
 * Two-phase: (1) record the intent under the lock, (2) move the old solution aside,
 * (3) scaffold a fresh stub (the test file is kept), (4) record review_of. A re-run
 * after a crash adopts whatever phase completed; a compile failure moves the old file back.
 */
function cmdReviewPrepare(args, raw) {
  const { slug } = parseNamedArgs(args, ['slug']);
  const record = requireRecord(slug);
  const session = require('./session.cjs');
  const scaffold = require('./scaffold.cjs');

  const cur = session.readCurrent();
  if (!cur || cur.flow !== 'review' || cur.problem !== slug) {
    core.error(`no review of ${slug} is in progress; run \`review start --slug ${slug}\` first`);
  }

  const derived = scaffold.derivePaths(record);

  const finish = (archiveAbs, adopted) => {
    const result = scaffold.scaffoldProblem(slug);
    if (result.compile_error) {
      // Put the old solution back exactly; drop the intent so a retry starts clean.
      if (!fs.existsSync(derived.solution) || normaliseJava(fs.readFileSync(derived.solution, 'utf-8')) === normaliseJava(scaffold.renderSolutionStub(record, derived))) {
        fs.renameSync(archiveAbs, derived.solution);
      }
      session.mergeCurrent({ review_intent: null });
      process.exitCode = 1;
      core.output({ ...result, restored_original: true }, raw);
      return;
    }
    const merged = session.mergeCurrent({
      review_of: relToData(archiveAbs),
      review_intent: null,
      review_baseline: baselineFor(slug, cur),
      rung_raised_at: new Date().toISOString(),
    }, { flow: 'review', problem: slug });
    core.output({ ...result, archived: merged.review_of, adopted, review_baseline: merged.review_baseline }, raw);
  };

  // Already done: idempotent.
  if (cur.review_of && fs.existsSync(absFromData(cur.review_of))) {
    const result = scaffold.scaffoldProblem(slug);
    core.output({ ...result, archived: cur.review_of, adopted: true, review_baseline: cur.review_baseline || null }, raw);
    return;
  }

  // Crash after the move: adopt the intended archive.
  if (cur.review_intent && fs.existsSync(absFromData(cur.review_intent.archive))) {
    finish(absFromData(cur.review_intent.archive), true);
    return;
  }

  if (!fs.existsSync(derived.solution)) {
    // Crash with no intent recorded: adopt an archive made after this run started.
    const dir = archiveDir(slug);
    const startedMs = Date.parse(cur.started);
    const candidates = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter((f) => !f.includes('-new-')).map((f) => path.join(dir, f))
        .filter((f) => fs.statSync(f).mtimeMs >= startedMs - 1000)
      : [];
    if (candidates.length === 1) { finish(candidates[0], true); return; }
    core.error(`no solution file for ${slug} to put aside (${derived.solution})`);
  }

  const current = fs.readFileSync(derived.solution, 'utf-8');
  if (normaliseJava(current) === normaliseJava(scaffold.renderSolutionStub(record, derived))) {
    core.error(`the solution file for ${slug} is an untouched stub; there is nothing to put aside`);
  }

  const archiveAbs = path.join(archiveDir(slug), `${stamp()}-${derived.class}.java.txt`);
  session.mergeCurrent({ review_intent: { archive: relToData(archiveAbs), at: new Date().toISOString() } },
    { flow: 'review', problem: slug });
  fs.mkdirSync(path.dirname(archiveAbs), { recursive: true });
  fs.renameSync(derived.solution, archiveAbs);
  finish(archiveAbs, false);
}

// ─── blind pair ────────────────────────────────────────────────────────────────

function blindRoot() {
  return paths.scratchDir();
}

function cleanupBlind() {
  const root = blindRoot();
  if (!fs.existsSync(root)) return 0;
  let n = 0;
  for (const f of fs.readdirSync(root)) {
    if (f.startsWith('blind-')) {
      fs.rmSync(path.join(root, f), { recursive: true, force: true });
      n += 1;
    }
  }
  return n;
}

/**
 * Two comment-stripped copies, A and B, in random order inside a fresh
 * state/scratch/blind-<random>/ directory (gitignored, never committed). The mapping is
 * returned on stdout only and never written to disk, so the comparer cannot find it.
 */
function cmdReviewBlindPair(args, raw) {
  if (args.includes('--cleanup')) {
    core.output({ cleaned: cleanupBlind() }, raw);
    return;
  }
  const { slug } = parseNamedArgs(args, ['slug']);
  const record = requireRecord(slug);
  const session = require('./session.cjs');
  const scaffold = require('./scaffold.cjs');
  const cur = session.readCurrent();
  if (!cur || cur.flow !== 'review' || cur.problem !== slug || !cur.review_of) {
    core.error(`no prepared review of ${slug} is in progress`);
  }
  const derived = scaffold.derivePaths(record);
  const oldSrc = fs.readFileSync(absFromData(cur.review_of), 'utf-8');
  const newSrc = fs.readFileSync(derived.solution, 'utf-8');
  cleanupBlind();
  const dir = path.join(blindRoot(), 'blind-' + crypto.randomBytes(6).toString('hex'));
  fs.mkdirSync(dir, { recursive: true });
  const oldFirst = crypto.randomInt(2) === 0;
  const a = oldFirst ? oldSrc : newSrc;
  const b = oldFirst ? newSrc : oldSrc;
  fs.writeFileSync(path.join(dir, 'A.java'), normaliseJava(a) + '\n');
  fs.writeFileSync(path.join(dir, 'B.java'), normaliseJava(b) + '\n');
  core.output({
    a: path.join(dir, 'A.java'),
    b: path.join(dir, 'B.java'),
    mapping: { A: oldFirst ? 'old' : 'new', B: oldFirst ? 'new' : 'old' },
    identical: normaliseJava(oldSrc) === normaliseJava(newSrc),
  }, raw);
}

// ─── restore ───────────────────────────────────────────────────────────────────

/**
 * Bring the old solution back, as a swap: the newer file is archived first
 * (…-new-<Class>.java.txt), so neither version is ever lost. Hash-guarded so a re-run
 * after a crash never swaps twice. Allowed after the comparison, or with --abandon.
 */
function cmdReviewRestore(args, raw) {
  const { slug } = parseNamedArgs(args, ['slug']);
  const abandon = args.includes('--abandon');
  const record = requireRecord(slug);
  const session = require('./session.cjs');
  const scaffold = require('./scaffold.cjs');
  const cur = session.readCurrent();
  if (!cur || cur.flow !== 'review' || cur.problem !== slug || !cur.review_of) {
    core.error(`no prepared review of ${slug} is in progress`);
  }
  if (!abandon && !(cur.completed_steps || []).includes('review_compared')) {
    core.error('restore runs after the comparison (review_compared), or with --abandon');
  }
  if (cur.review_restored) {
    core.output({ restored: true, already: true, kept: 'old', new_archive: cur.review_restored.new_archive }, raw);
    return;
  }
  const derived = scaffold.derivePaths(record);
  const oldAbs = absFromData(cur.review_of);
  const intent = cur.review_restore_intent;

  if (intent) {
    // Crash mid-swap: decide from content hashes what already happened.
    const solHash = fs.existsSync(derived.solution) ? sha256(fs.readFileSync(derived.solution, 'utf-8')) : null;
    if (solHash === intent.old_hash) {
      const merged = session.mergeCurrent({ review_restored: { new_archive: intent.new_archive, at: new Date().toISOString() }, review_restore_intent: null });
      core.output({ restored: true, already: true, kept: 'old', new_archive: merged.review_restored.new_archive }, raw);
      return;
    }
  }

  if (!fs.existsSync(oldAbs)) core.error(`the archived solution ${cur.review_of} is missing`);
  const oldHash = sha256(fs.readFileSync(oldAbs, 'utf-8'));
  const newAbs = path.join(archiveDir(slug), `${stamp()}-new-${derived.class}.java.txt`);
  const newArchive = intent ? intent.new_archive : relToData(newAbs);
  if (!intent) {
    session.mergeCurrent({ review_restore_intent: { old_hash: oldHash, new_archive: newArchive } });
  }
  const newTarget = absFromData(newArchive);
  fs.mkdirSync(path.dirname(newTarget), { recursive: true });
  if (fs.existsSync(derived.solution) && !fs.existsSync(newTarget)) fs.renameSync(derived.solution, newTarget);
  fs.copyFileSync(oldAbs, derived.solution);
  session.mergeCurrent({ review_restored: { new_archive: newArchive, at: new Date().toISOString() }, review_restore_intent: null });
  core.output({ restored: true, already: false, kept: 'old', new_archive: newArchive, solution: derived.solution }, raw);
}

module.exports = {
  cmdReviewList,
  cmdReviewSuggest,
  cmdReviewStart,
  cmdReviewPrepare,
  cmdReviewBlindPair,
  cmdReviewRestore,
  buildRows,
  buildLegacyResolver,
  sortRows,
  suggest,
  normaliseJava,
  gradeWords,
  COOLDOWN_DAYS,
};
