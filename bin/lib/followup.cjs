/**
 * Recruiter follow-ups — an optional, interview-style variation on a problem the user already
 * solved ("solve it again without .sort"), worked through the normal loop but never counted in
 * the user's results.
 *
 * Verbs: start, select, prepare, decline, note.
 *
 * Each follow-up lives in its own pair of files, <Class>Followup<Id>.java and
 * <Class>Followup<Id>Test.java, next to the original. Review mode can then put the original
 * class aside and re-stub it without breaking any follow-up, and earlier follow-ups' tests are
 * never re-run by a later one. Isolation from mastery is the CLI's job: while current.json says
 * flow=followup, state append stamps the follow-up's events and every results reader drops them.
 */

const fs = require('fs');
const path = require('path');
const core = require('./core.cjs');
const paths = require('./paths.cjs');

const SOLVED = new Set(['revealed', 'solved_with_hints', 'solved_unaided']);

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

function requireRecord(slug) {
  const catalog = require('./catalog.cjs');
  core.assertSlug(slug, 'problem slug');
  const record = catalog.findRecord(slug);
  if (!record) core.error('No catalog record for ' + slug);
  return record;
}

function idCamel(id) {
  return id.split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join('');
}

/** The follow-up's own solution/test/report paths, beside the original problem's. */
function followupPaths(record, id) {
  core.assertSlug(id, 'follow-up id');
  const scaffold = require('./scaffold.cjs');
  fs.mkdirSync(paths.practiceDir(), { recursive: true }); // resolveUnder realpaths it
  const base = scaffold.derivePaths(record);
  const segment = scaffold.toPackageSegment(record.patterns[0]);
  const cls = base.class + 'Followup' + idCamel(id);
  const fqcn = base.package + '.' + cls + 'Test';
  return {
    package: base.package,
    class: cls,
    fqcn,
    solution: paths.resolveUnder(paths.practiceDir(), 'src', 'main', 'java', 'katana', segment, cls + '.java'),
    test: paths.resolveUnder(paths.practiceDir(), 'src', 'test', 'java', 'katana', segment, cls + 'Test.java'),
    report: paths.resolveUnder(paths.practiceDir(), 'target', 'surefire-reports', fqcn + '.txt'),
  };
}

function followupEvents(slug) {
  const state = require('./state.cjs');
  return state.readAllEvents().filter((e) => e.event === 'followup_finished' && e.problem === slug);
}

function hasSolve(slug) {
  const state = require('./state.cjs');
  return state.readEvents().some((e) => e.event === 'attempt_finished' && e.problem === slug && SOLVED.has(e.outcome));
}

// ─── start ─────────────────────────────────────────────────────────────────────

function cmdFollowupStart(args, raw) {
  const { slug } = parseNamedArgs(args, ['slug']);
  requireRecord(slug);
  const session = require('./session.cjs');
  if (!session.readCurrent() && !hasSolve(slug)) {
    core.error(`${slug} has no solved attempt yet; a follow-up comes after the original is solved`);
  }
  const result = session.startFlow('followup', slug, []);
  const done = followupEvents(slug).filter((e) => e.outcome !== 'declined').map((e) => ({
    id: e.followup_id, constraint: e.constraint, outcome: e.outcome, at: e.ts,
  }));
  core.output({ ...result, earlier_followups: done }, raw);
}

// ─── select ────────────────────────────────────────────────────────────────────

/**
 * Choose the variation. May be replaced until the files are prepared (`scaffolded`), so a
 * bad signature never strands the run. Refuses an id that already has files or a recorded
 * follow-up, so the user never reopens their own earlier answer.
 */
function cmdFollowupSelect(args, raw) {
  const { slug, id } = parseNamedArgs(args, ['slug', 'id']);
  const method = parseMultiwordArg(args, 'method');
  const constraint = parseMultiwordArg(args, 'constraint');
  const record = requireRecord(slug);
  core.assertSlug(id, 'follow-up id');
  if (!method) core.error('followup select needs --method "<return type> <name>(<params>)"');
  if (!constraint) core.error('followup select needs --constraint "<one line>"');
  const scaffold = require('./scaffold.cjs');
  if (!scaffold.isMethodSignature(method.trim())) {
    core.error(`--method must be one method signature like "int[] twoSumNoSort(int[] nums, int target)" (got: ${method})`);
  }

  const session = require('./session.cjs');
  const cur = session.readCurrent();
  if (!cur || cur.flow !== 'followup' || cur.problem !== slug) {
    core.error(`no follow-up on ${slug} is in progress; run \`followup start --slug ${slug}\` first`);
  }
  if ((cur.completed_steps || []).includes('scaffolded')) {
    core.error(`the follow-up files are already prepared for ${cur.variant}; finish it or abandon it`);
  }
  const fp = followupPaths(record, id);
  const used = followupEvents(slug).some((e) => e.followup_id === id && e.outcome !== 'declined');
  if (used || fs.existsSync(fp.solution) || fs.existsSync(fp.test)) {
    core.error(`follow-up id "${id}" was already used on ${slug}; pick another id (e.g. ${id}-2)`);
  }
  const merged = session.mergeCurrent({
    variant: `${slug}--${id}`,
    followup: { id, method: method.trim(), constraint: constraint.trim() },
  }, { flow: 'followup', problem: slug });
  core.output({ selected: true, variant: merged.variant, followup: merged.followup, class: fp.class }, raw);
}

// ─── prepare ───────────────────────────────────────────────────────────────────

/**
 * Create the follow-up's solution stub and test skeleton (template-only, never editing an
 * existing file), compile, and write the variant record the blind graders read instead of
 * the catalog record. Idempotent: existing files are kept.
 */
function cmdFollowupPrepare(args, raw) {
  const { slug } = parseNamedArgs(args, ['slug']);
  const edgeJson = parseNamedArgs(args, ['edge-cases'])['edge-cases'];
  const record = requireRecord(slug);
  const session = require('./session.cjs');
  const scaffold = require('./scaffold.cjs');
  const cur = session.readCurrent();
  if (!cur || cur.flow !== 'followup' || cur.problem !== slug || !cur.followup) {
    core.error(`select the variation first: \`followup select --slug ${slug} --id <id> --method "..." --constraint "..."\``);
  }
  let edgeCases = [];
  if (edgeJson !== null) {
    try { edgeCases = JSON.parse(edgeJson); } catch (err) { core.error('--edge-cases must be a JSON array of strings: ' + err.message); }
    if (!Array.isArray(edgeCases) || !edgeCases.every((x) => typeof x === 'string')) {
      core.error('--edge-cases must be a JSON array of strings');
    }
  }

  const { id, method, constraint } = cur.followup;
  const fp = followupPaths(record, id);
  const repoRoot = paths.repoRoot();
  const restatement = `Follow-up on ${record.title}: ${constraint}`;

  let createdSolution = false;
  let createdTest = false;
  if (!fs.existsSync(fp.solution)) {
    const tmpl = fs.readFileSync(path.join(repoRoot, 'katana', 'templates', 'Solution.java.tmpl'), 'utf-8');
    const filled = scaffold.fillTemplate(tmpl, {
      PACKAGE: fp.package, CLASS: fp.class, IMPORTS: scaffold.javaUtilImports(method),
      BODY: scaffold.renderSolutionBody(method), SLUG: `${slug} follow-up ${id}`,
      URL: record.url, RESTATEMENT: restatement,
    });
    fs.mkdirSync(path.dirname(fp.solution), { recursive: true });
    core.atomicWriteFileSync(fp.solution, filled);
    createdSolution = true;
  }
  if (!fs.existsSync(fp.test)) {
    const tmpl = fs.readFileSync(path.join(repoRoot, 'katana', 'templates', 'SolutionTest.java.tmpl'), 'utf-8');
    const cases = edgeCases.length > 0 ? edgeCases : ['the constraint holds on a typical input'];
    const filled = scaffold.fillTemplate(tmpl, {
      PACKAGE: fp.package, CLASS: fp.class, IMPORTS: scaffold.javaUtilImports(method),
      EDGE_CASE_TESTS: scaffold.renderEdgeCaseTests(cases),
    });
    fs.mkdirSync(path.dirname(fp.test), { recursive: true });
    core.atomicWriteFileSync(fp.test, filled);
    createdTest = true;
  }

  const maven = require('./maven.cjs');
  const compile = maven.runMaven(['-q', '-B', '-f', paths.pomPath(), 'test-compile']);
  if (compile.exitCode !== 0) {
    const cleaned = [];
    if (createdSolution) { fs.rmSync(fp.solution, { force: true }); cleaned.push(fp.solution); }
    if (createdTest) { fs.rmSync(fp.test, { force: true }); cleaned.push(fp.test); }
    const combined = (compile.stdout + '\n' + compile.stderr).trim();
    process.exitCode = 1;
    core.output({
      prepared: false, compile_error: true, detail: combined.split('\n').slice(-40).join('\n'),
      cleaned_up: cleaned, offending_files: scaffold.offendingFiles(combined),
      hint: 'fix the signature with `followup select` (allowed until the files are prepared) and prepare again',
    }, raw);
    return;
  }

  // The variant record: shaped like a catalog record, so the complexity assessor and the
  // blind reviewer keep their three-input contract. It names the one method to judge.
  const variantRecord = {
    ...record,
    slug: `${slug}--${id}`,
    title: `${record.title} (follow-up: ${constraint})`,
    restatement: `${record.restatement}\n\nFollow-up constraint: ${constraint}\nJudge only the method \`${method}\` in class ${fp.class}.`,
    signature: method,
    followup: { of: slug, id, constraint, method, class: fp.class },
    required_edge_cases: edgeCases.length > 0 ? edgeCases : record.required_edge_cases,
  };
  const variantPath = path.join(paths.scratchDir(), `followup-${slug}-${id}.json`);
  fs.mkdirSync(path.dirname(variantPath), { recursive: true });
  fs.writeFileSync(variantPath, JSON.stringify(variantRecord, null, 2) + '\n');

  // Scaffolded: record the files and restart the hint-evidence window, under the lock.
  session.mergeCurrent({
    files: { solution: fp.solution, test: fp.test },
    rung_raised_at: new Date().toISOString(),
    completed_steps: Array.from(new Set([...(cur.completed_steps || []), 'scaffolded'])),
    state: 'S4_SCAFFOLD',
    variant_record: variantPath,
  }, { flow: 'followup', problem: slug });

  core.output({
    prepared: true, solution: fp.solution, test: fp.test, fqcn: fp.fqcn, class: fp.class,
    variant_record: variantPath, solution_existed: !createdSolution, test_existed: !createdTest,
    ...scaffold.testAuthoringStatus(fp.test),
  }, raw);
}

// ─── decline ───────────────────────────────────────────────────────────────────

/** Record "offered and declined" in the current run, once. Never stamped as a follow-up. */
function cmdFollowupDecline(args, raw) {
  const { slug } = parseNamedArgs(args, ['slug']);
  requireRecord(slug);
  const session = require('./session.cjs');
  const state = require('./state.cjs');
  const cur = session.readCurrent();
  if (cur && cur.flow === 'followup') core.error('decline is answered at the end of a solve, not inside a follow-up');
  const sessionId = cur ? cur.session : null;
  const already = sessionId && followupEvents(slug).some((e) => e.outcome === 'declined' && e.session === sessionId);
  if (already) {
    core.output({ declined: true, already: true }, raw);
    return;
  }
  const r = state.appendEvent({ type: 'followup_finished', problem: slug, patterns: null, json: JSON.stringify({ outcome: 'declined' }) });
  core.output({ declined: true, already: false, seq: r.seq, session: r.session }, raw);
}

// ─── note ──────────────────────────────────────────────────────────────────────

const NOTE_HEADER = [
  '| date | follow-up | constraint | approach | complexity | outcome |',
  '|---|---|---|---|---|---|',
];

function cell(v) {
  return String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\n/g, ' ').trim();
}

/**
 * Upsert one row in knowledge/followups/<slug>.md (outside knowledge/problems/, so the problem
 * index and the frontmatter repair never mistake it for a problem note).
 */
function cmdFollowupNote(args, raw) {
  const { slug, json } = parseNamedArgs(args, ['slug', 'json']);
  const record = requireRecord(slug);
  let data;
  try { data = JSON.parse(json || ''); } catch (err) { core.error('--json must be valid JSON: ' + err.message); }
  for (const k of ['id', 'constraint', 'approach', 'complexity', 'outcome']) {
    if (!data || typeof data[k] !== 'string' || !data[k].trim()) core.error(`--json needs a non-empty "${k}"`);
  }
  core.assertSlug(data.id, 'follow-up id');
  const notePath = path.join(paths.knowledgeDir(), 'followups', `${slug}.md`);
  fs.mkdirSync(path.dirname(notePath), { recursive: true });
  let rows = [];
  if (fs.existsSync(notePath)) {
    rows = fs.readFileSync(notePath, 'utf-8').split('\n').filter((l) => /^\| \d{4}-/.test(l));
  }
  const row = `| ${new Date().toISOString().slice(0, 10)} | ${cell(data.id)} | ${cell(data.constraint)} | ${cell(data.approach)} | ${cell(data.complexity)} | ${cell(data.outcome)} |`;
  const idx = rows.findIndex((l) => l.split('|')[2] && l.split('|')[2].trim() === data.id);
  if (idx === -1) rows.push(row); else rows[idx] = row;
  const content = [`# ${record.title} — recruiter follow-ups`, '', ...NOTE_HEADER, ...rows, ''].join('\n');
  core.atomicWriteFileSync(notePath, content);
  core.output({ written: true, path: notePath, rows: rows.length }, raw);
}

module.exports = {
  cmdFollowupStart,
  cmdFollowupSelect,
  cmdFollowupPrepare,
  cmdFollowupDecline,
  cmdFollowupNote,
  followupPaths,
};
