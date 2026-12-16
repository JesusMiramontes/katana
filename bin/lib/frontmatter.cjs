/**
 * Frontmatter — the one place a problem note's attempt/outcome/max_hint_depth/verdict
 * fields are derived from the authoritative event log rather than trusted from whatever the
 * lecturer provisionally wrote at S9_LECTURE (which runs BEFORE S12_RECORD's attempt_finished
 * event exists). Backs both the per-session sync call `katana/workflows/session.md`'s
 * S12_RECORD makes after every attempt, and the one-time `repair-frontmatter` (no --problem)
 * run across every existing note — same engine, same idempotent rewrite, no git action of its
 * own either way.
 */

const fs = require('fs');
const path = require('path');
const core = require('./core.cjs');
const paths = require('./paths.cjs');
const state = require('./state.cjs');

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

/** The frontmatter keys this module is ever allowed to touch. */
const MANAGED_KEYS = Object.freeze(['attempt', 'outcome', 'max_hint_depth', 'verdict', 'last_review']);
// Keys inserted when the line is missing (the four original keys are only ever rewritten,
// because the lecturer always writes them). last_review appears after a note's first review.
const INSERTABLE_KEYS = Object.freeze(['last_review']);

/** "2026-12-16, new solution better" from the latest review_compared for the slug, or null. */
function deriveLastReview(slug) {
  const all = state.readAllEvents().filter((e) => e.event === 'review_compared' && e.problem === slug);
  if (all.length === 0) return null;
  const e = all[all.length - 1];
  const date = String(e.ts || '').slice(0, 10);
  const verdict = e.winner === 'tie' ? 'tie' : e.winner === 'old' ? 'old solution better' : 'new solution better';
  const kept = e.kept === 'old' ? ', kept the old one' : '';
  return `${date}, ${verdict}${kept}`;
}

function deriveFields(events, slug) {
  const acc = state.replayProblem(events, slug);
  if (!acc || acc.attempts === 0) return null;
  return {
    attempt: acc.attempts,
    outcome: acc.last_outcome,
    max_hint_depth: acc.last_max_hint_depth,
    verdict: acc.last_verdict,
    last_review: deriveLastReview(slug),
  };
}

/**
 * Rewrite exactly MANAGED_KEYS' lines inside the frontmatter block, leaving every other
 * frontmatter key and the entire body byte-identical. A field whose derived value is null
 * (e.g. no test_run yet) leaves that line untouched rather than writing the literal "null".
 */
function rewriteFields(raw, fields) {
  const text = String(raw).replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  if (lines[0] !== '---') return { content: raw, changed: false, before: {} };
  let closeIdx = 1;
  while (closeIdx < lines.length && lines[closeIdx] !== '---') closeIdx++;
  if (closeIdx >= lines.length) return { content: raw, changed: false, before: {} };

  const before = {};
  let changed = false;
  for (let i = 1; i < closeIdx; i++) {
    const m = /^(\w+):\s*(.*)$/.exec(lines[i]);
    if (!m || !MANAGED_KEYS.includes(m[1])) continue;
    const key = m[1];
    before[key] = m[2].trim();
    const derived = fields[key];
    if (derived === undefined || derived === null) continue;
    const newValue = String(derived);
    if (before[key] !== newValue) {
      lines[i] = `${key}: ${newValue}`;
      changed = true;
    }
  }
  for (const key of INSERTABLE_KEYS) {
    const derived = fields[key];
    if (before[key] !== undefined || derived === undefined || derived === null) continue;
    lines.splice(closeIdx, 0, `${key}: ${derived}`);
    closeIdx += 1;
    changed = true;
  }
  return { content: lines.join('\n'), changed, before };
}

function repairOne(events, slug, notePath) {
  const raw = fs.readFileSync(notePath, 'utf-8');
  const fields = deriveFields(events, slug);
  if (!fields) {
    return { slug, path: notePath, skipped: true, reason: 'no attempt_finished event for this slug' };
  }
  const { content, changed, before } = rewriteFields(raw, fields);
  if (changed) {
    core.atomicWriteFileSync(notePath, content);
  }
  return { slug, path: notePath, skipped: false, changed, before, after: fields };
}

function cmdRepairFrontmatter(args, raw) {
  const { problem } = parseNamedArgs(args, ['problem']);
  const events = state.readEvents();

  let targets;
  if (problem) {
    core.assertSlug(problem, 'problem slug');
    targets = [{ slug: problem, notePath: paths.problemNotePath(problem) }];
  } else {
    const problemsDir = path.join(paths.knowledgeDir(), 'problems');
    if (!fs.existsSync(problemsDir)) {
      core.output({ repaired: true, notes: [], changed_count: 0 }, raw);
      return;
    }
    targets = fs.readdirSync(problemsDir)
      .filter((f) => f.endsWith('.md'))
      .map((f) => ({ slug: f.replace(/\.md$/, ''), notePath: path.join(problemsDir, f) }))
      .sort((a, b) => a.slug.localeCompare(b.slug));
  }

  const notes = [];
  for (const t of targets) {
    if (!fs.existsSync(t.notePath)) {
      notes.push({ slug: t.slug, path: t.notePath, skipped: true, reason: 'no such note' });
      continue;
    }
    notes.push(repairOne(events, t.slug, t.notePath));
  }

  const changedCount = notes.filter((n) => n.changed).length;
  core.output({ repaired: true, notes, changed_count: changedCount }, raw);
}

module.exports = { cmdRepairFrontmatter, deriveFields, rewriteFields, MANAGED_KEYS };
