/**
 * Textbook — the only mechanical writer of `<dataRepo>/knowledge/patterns/<pattern>.md`.
 *
 * `mergeTextbook` upserts exactly one `### <Problem Title>` sub-section under `## Info`,
 * keyed on heading text (D-R02), so a second lecture against the same problem replaces
 * that problem's own block and nothing else moves. `cmdTextbookInitStubs` renders a Tier 1
 * stub per pattern (D-R07/LECT-08), skipping any pattern that already has one.
 *
 * The decisions that forced this shape: D-R02 (the keyed upsert is what makes "nothing
 * lost, nothing duplicated" a property of the script, not of an LLM's good intentions),
 * D-06 (lectures append worked examples rather than restate the pattern), and D-R03 (the
 * per-sub-section budget, because a flat `## Info` cap and an accreting textbook are
 * mathematically incompatible past ~10 problems per pattern).
 *
 * The obvious simpler version — a lecturer `Write` of a freshly regenerated whole file —
 * is ARCHITECTURE.md Anti-Pattern 6: it silently drops every earlier sub-section the
 * instant the model's context window doesn't happen to reproduce them, which is the exact
 * failure mode this whole phase exists to prevent. So the only sanctioned mutation after
 * stub creation is read-inside-the-lock, upsert-by-heading-text, validate-before-write,
 * atomic-write — never a whole-file regeneration.
 */

const fs = require('fs');
const path = require('path');
const core = require('./core.cjs');
const paths = require('./paths.cjs');
const markdown = require('./markdown.cjs');

// ─── Arg parsing (local copy, same shape as hints.cjs/markdown.cjs) ────────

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

// ─── fillTemplate — copied verbatim from scaffold.cjs lines 81-87 ──────────
// (not exported there, so the literal `{{KEY}}` substitution is duplicated
// here rather than reaching into another module's private helper).

function fillTemplate(tmplContent, vars) {
  let out = tmplContent;
  for (const [key, value] of Object.entries(vars)) {
    out = out.split('{{' + key + '}}').join(value);
  }
  return out;
}

// ─── Containment check (local copy of markdown.cjs's isContainedIn shape) ─

function isUnder(baseDir, absPath) {
  let realBase;
  try {
    realBase = fs.realpathSync(baseDir);
  } catch {
    return false;
  }
  let toCheck = absPath;
  while (!fs.existsSync(toCheck)) {
    const parent = path.dirname(toCheck);
    if (parent === toCheck) break;
    toCheck = parent;
  }
  let realToCheck;
  try {
    realToCheck = fs.realpathSync(toCheck);
  } catch {
    return false;
  }
  return realToCheck === realBase || realToCheck.startsWith(realBase + path.sep);
}

/** --block must resolve inside the data repo or the public repo root; a symlinked scratch
 * file pointing elsewhere is caught by the realpath check inside isUnder (T-02-15). */
function resolveBlockPath(blockArg) {
  const abs = path.isAbsolute(blockArg) ? blockArg : path.resolve(process.cwd(), blockArg);
  if (isUnder(paths.dataRepo(), abs) || isUnder(paths.repoRoot(), abs)) {
    return abs;
  }
  core.error('--block path escapes ' + paths.repoRoot() + ' and ' + paths.dataRepo());
}

// ─── problemTitle validation (T-02-13) ─────────────────────────────────────

/**
 * problemTitle is free text from the catalog record's `title` field — the only
 * non-slug free-text argument in the whole CLI that becomes structural markup (a `###`
 * heading). Deliberately throws a plain, catchable Error rather than calling core.error:
 * mergeTextbook is a library function callers may invoke directly (not only through the
 * CLI), and a caller validating input before committing to a merge needs a value it can
 * catch, not a process.exit(1) that tears down its own process.
 */
function validateProblemTitle(title) {
  if (typeof title !== 'string' || title.trim() === '') {
    throw new Error('problemTitle must be a non-empty string');
  }
  if (/[\n\r]/.test(title)) {
    throw new Error('problemTitle must be a single line (no newlines)');
  }
  if (title.length > 120) {
    throw new Error('problemTitle must be at most 120 characters');
  }
  if (title.includes('#')) {
    throw new Error(
      "problemTitle must not contain '#' — a '#' inside a heading's text creates a nested " +
      'heading on re-parse and could split \'## Info\' into a bogus section, silently ' +
      'orphaning every later sub-section'
    );
  }
}

// ─── Block body normalisation ──────────────────────────────────────────────

/**
 * Normalise only: CRLF to LF, trailing-whitespace strip per line, collapse of 2+
 * consecutive blank lines to one, and trim of leading/trailing blank lines. Never
 * reformat, reflow or rewrite the prose itself — the lecturer authored it.
 */
function normalizeBlockBody(body) {
  let text = String(body).replace(/\r\n/g, '\n');
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n');
  text = text.replace(/\n{3,}/g, '\n\n');
  text = text.replace(/^\n+/, '').replace(/\n+$/, '');
  return text;
}

/**
 * S9_LECTURE tells the lecturer agent to return "one `### <problem title>` block" — the
 * heading is part of the returned text. mergeTextbook always synthesizes its own
 * `### <problemTitle>` heading as the single source of truth for the upsert-by-heading
 * match, so if the block body already starts with that exact heading line, strip it here
 * before concatenation. Without this, the synthesized heading and the block's own heading
 * both land in the written output, duplicating the `### <title>` line. Callers whose block
 * body never includes its own heading are unaffected — there is nothing to strip.
 */
function stripOwnHeading(body, problemTitle) {
  const text = String(body).replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  let i = 0;
  while (i < lines.length && lines[i].trim() === '') i++;
  if (i < lines.length && lines[i].trim() === `### ${problemTitle.trim()}`) {
    lines.splice(i, 1);
    return lines.join('\n');
  }
  return text;
}

// ─── Info-range / sub-section helpers (re-scan after every mutation) ──────

function findInfoRange(headings) {
  const infoHeading = headings.find((h) => h.title === 'Info');
  if (!infoHeading) return null;
  const idx = headings.findIndex((h) => h.line === infoHeading.line);
  const nextHeadingLine = headings[idx + 1] ? headings[idx + 1].line : null;
  return { infoHeading, nextHeadingLine };
}

function h3InRange(h3, startLine, endLineExclusive) {
  return h3
    .filter((h) => h.line > startLine && (endLineExclusive == null || h.line < endLineExclusive))
    .sort((a, b) => a.line - b.line);
}

function countSubsectionsInInfo(lines) {
  const rescan = markdown.scanSections(lines.join('\n'));
  const range = findInfoRange(rescan.headings);
  if (!range) return 0;
  return h3InRange(rescan.h3, range.infoHeading.line, range.nextHeadingLine).length;
}

// ─── Key takeaways bullet append ───────────────────────────────────────────

/**
 * Read the cap from markdown.TAKEAWAY_CAP['pattern-textbook'].max — never a second
 * hardcoded copy here. The number is defined once, in bin/lib/markdown.cjs, and exported
 * precisely so this pre-check and the validator's own takeaway-count finding cannot
 * disagree. A second copy of the cap in this file is the same failure the shared scanner
 * and the shared finding-emitter exist to prevent, one level down: change the cap in one
 * file and this module would silently refuse a bullet the validator would have accepted,
 * or append one the validator then rejects — turning every subsequent merge for that
 * pattern into a no-op write.
 *
 * This module still emits no finding of its own and owns no budget logic: reading an
 * exported bound to decide whether to *offer* a bullet is not the same as deciding whether
 * the file is valid — markdown.validateContent remains the only judge.
 */
function appendTakeawayBullet(lines, takeawayText) {
  const cap = markdown.TAKEAWAY_CAP['pattern-textbook'];
  const text = lines.join('\n');
  const rescan = markdown.scanSections(text);
  const ktHeading = rescan.headings.find((h) => h.title === 'Key takeaways');
  if (!ktHeading) {
    return { lines: rescan.lines, added: false, skipped: null };
  }
  const idx = rescan.headings.findIndex((h) => h.line === ktHeading.line);
  const nextH = rescan.headings[idx + 1] ? rescan.headings[idx + 1].line : null;

  const startIdx = ktHeading.line; // first content line's 0-based index (the line AFTER the heading)
  const endIdx = nextH != null ? nextH - 1 : rescan.lines.length;

  const existingBullets = [];
  for (let i = startIdx; i < endIdx; i++) {
    const line = rescan.lines[i];
    if (line === undefined) continue;
    const trimmed = line.replace(/^[ \t]+/, '');
    if (trimmed[0] === '-' || trimmed[0] === '*' || trimmed[0] === '+') existingBullets.push(line.trim());
  }

  const candidate = `- ${String(takeawayText).trim()}`;

  if (existingBullets.some((b) => b === candidate)) {
    return { lines: rescan.lines, added: false, skipped: 'duplicate' };
  }
  // Never append past the cap, and never delete an existing bullet to make room —
  // history is never dropped. The caller is told so the user can be informed.
  if (existingBullets.length >= cap.max) {
    return { lines: rescan.lines, added: false, skipped: 'cap-reached' };
  }

  let insertAt = endIdx;
  while (insertAt > startIdx && rescan.lines[insertAt - 1] !== undefined && rescan.lines[insertAt - 1].trim() === '') {
    insertAt--;
  }
  const hasNext = nextH != null;
  const insertion = hasNext ? [candidate, ''] : [candidate];
  const newLines = rescan.lines.slice();
  newLines.splice(insertAt, endIdx - insertAt, ...insertion);

  return { lines: newLines, added: true, skipped: null };
}

// ─── Frontmatter: problems_covered + updated, line-oriented only ──────────

function updateFrontmatter(lines, problemSlug) {
  if (lines[0] !== '---') {
    return { lines, problemsCovered: [] };
  }
  let closeIdx = 1;
  while (closeIdx < lines.length && lines[closeIdx] !== '---') closeIdx++;

  const newLines = lines.slice();
  const today = new Date().toISOString().slice(0, 10);
  let problemsCovered = [];

  for (let k = 1; k < closeIdx; k++) {
    const line = newLines[k];
    if (/^problems_covered:/.test(line)) {
      const m = /\[(.*)\]/.exec(line);
      const existing = m && m[1].trim() !== ''
        ? m[1].split(',').map((s) => s.trim()).filter(Boolean)
        : [];
      if (!existing.includes(problemSlug)) existing.push(problemSlug);
      problemsCovered = existing;
      newLines[k] = `problems_covered: [${existing.join(', ')}]`;
    } else if (/^updated:/.test(line)) {
      newLines[k] = `updated: ${today}`;
    }
  }

  return { lines: newLines, problemsCovered };
}

// ─── mergeTextbook — pure-ish; calls no core.output ────────────────────────

function mergeTextbook({ pattern, problemTitle, problemSlug, blockBody, takeaway }) {
  core.assertSlug(pattern, 'pattern');
  core.assertSlug(problemSlug, 'slug');
  validateProblemTitle(problemTitle);

  // The only way the destination path is constructed.
  const dest = paths.patternTextbookPath(pattern);
  if (!fs.existsSync(dest)) {
    core.error(
      `No textbook exists yet for pattern "${pattern}" — run ` +
      '`node bin/katana-tools.cjs textbook init-stubs` first. A merge into a non-existent ' +
      "textbook would mean the stub's once-written 'What is?' / 'TL;DR' / 'ELI5' were never " +
      'authored, and the file would be permanently shallow.'
    );
  }

  let outcome;

  core.withStateLock(paths.stateDir(), () => {
    // Read inside the lock (the freshCur pattern, hints.cjs lines 234-246) — a merge must
    // act on the file as it exists the instant the lock is held, never a copy read before
    // the lock was acquired.
    const raw = fs.readFileSync(dest, 'utf-8');
    const scan = markdown.scanSections(raw);
    let lines = scan.lines.slice();

    const range = findInfoRange(scan.headings);
    if (!range) {
      core.error(`"${dest}" has no '## Info' heading — it is not a valid pattern textbook`);
    }
    const { infoHeading, nextHeadingLine } = range;
    const h3List = h3InRange(scan.h3, infoHeading.line, nextHeadingLine);

    const matchIdx = h3List.findIndex((h) => h.title.trim() === problemTitle.trim());
    const dedupedBlockBody = stripOwnHeading(blockBody, problemTitle);
    const blockLines = [`### ${problemTitle}`, ...normalizeBlockBody(dedupedBlockBody).split('\n')];

    let action;
    if (matchIdx !== -1) {
      // Upsert by heading text: replace that sub-section's lines only. This is the one
      // property that makes "a second merge for the same problem is an update of that
      // problem's own block, nothing else moves" decidable.
      action = 'replaced';
      const start = h3List[matchIdx].line;
      const end = matchIdx + 1 < h3List.length ? h3List[matchIdx + 1].line : nextHeadingLine;
      const startIdx = start - 1;
      const endIdx = end != null ? end - 1 : lines.length;
      const hasNext = end != null;
      const spliceLines = hasNext ? [...blockLines, ''] : blockLines;
      lines.splice(startIdx, endIdx - startIdx, ...spliceLines);
    } else {
      // No match — append at the end of the Info range, after the last existing
      // sub-section, preserving a single blank line between sub-sections.
      action = 'inserted';
      let insertIdx = nextHeadingLine != null ? nextHeadingLine - 1 : lines.length;
      while (
        insertIdx > infoHeading.line &&
        lines[insertIdx - 1] !== undefined &&
        lines[insertIdx - 1].trim() === ''
      ) {
        insertIdx--;
      }
      const hasNext = nextHeadingLine != null;
      const spliceLines = hasNext ? ['', ...blockLines, ''] : ['', ...blockLines];
      lines.splice(insertIdx, 0, ...spliceLines);
    }

    const infoSubsectionsAfter = countSubsectionsInInfo(lines);

    let takeawayAdded = false;
    let takeawaySkipped = null;
    if (takeaway && String(takeaway).trim() !== '') {
      const result = appendTakeawayBullet(lines, takeaway);
      lines = result.lines;
      takeawayAdded = result.added;
      takeawaySkipped = result.skipped;
    }

    const fm = updateFrontmatter(lines, problemSlug);
    lines = fm.lines;

    let mergedContent = lines.join('\n');
    mergedContent = mergedContent.replace(/\n+$/, '') + '\n'; // guaranteed single trailing newline

    // Validate before writing. state/scratch/ is CLAUDE.md house rule 1's named
    // write-through exception, so a plain direct write is permitted here — the same
    // latitude bin/lib/maven.cjs already takes for the mvn log.
    fs.mkdirSync(paths.scratchDir(), { recursive: true });
    const scratchPath = path.join(paths.scratchDir(), `textbook-merge-${pattern}-${process.pid}.md`);
    fs.writeFileSync(scratchPath, mergedContent, 'utf-8');

    // The exported finding-emitter from plan 02-01. Classifies by `dest`, validates the
    // in-memory string. Do not re-implement budget checking or finding emission here —
    // a second copy is how the validator and the merger come to disagree about what is
    // over budget, which negates plan 02-01's must-have.
    const validation = markdown.validateContent(mergedContent, dest);
    try {
      fs.unlinkSync(scratchPath);
    } catch {
      /* already gone */
    }

    if (!validation.valid) {
      outcome = { merged: false, valid: false, dest, findings: validation.findings };
      return;
    }

    // The only durable write — atomic, inside the lock. Never a direct raw write on dest.
    core.atomicWriteFileSync(dest, mergedContent);

    outcome = {
      merged: true,
      valid: true,
      dest,
      action,
      problems_covered: fm.problemsCovered,
      takeaway_added: takeawayAdded,
      takeaway_skipped: takeawaySkipped,
      info_subsections: infoSubsectionsAfter,
      findings: [],
    };
  });

  return outcome;
}

// ─── cmdTextbookMerge — the single core.output caller ──────────────────────

function cmdTextbookMerge(args, raw) {
  const { pattern, problem, title, block, takeaway } = parseNamedArgs(
    args,
    ['pattern', 'problem', 'title', 'block', 'takeaway']
  );
  if (!pattern || !problem || !title || !block) {
    core.error(
      'Usage: katana-tools textbook merge --pattern <slug> --problem <slug> --title <text> ' +
      '--block <path> [--takeaway <text>]'
    );
  }

  const blockAbs = resolveBlockPath(block);
  if (!fs.existsSync(blockAbs)) {
    core.error('No such --block file: ' + blockAbs);
  }
  const blockBody = fs.readFileSync(blockAbs, 'utf-8');

  const result = mergeTextbook({
    pattern,
    problemTitle: title,
    problemSlug: problem,
    blockBody,
    takeaway: takeaway || null,
  });

  if (!result.valid) {
    process.exitCode = 1;
  }
  core.output(result, raw);
}

// ─── cmdTextbookInitStubs — idempotent Tier 1 stub generation ──────────────

function cmdTextbookInitStubs(args, raw) {
  const named = parseNamedArgs(args, ['pattern'], ['force-content']);
  const pattern = named.pattern;

  paths.ensureStateTree();

  const templatePath = path.join(paths.repoRoot(), 'katana', 'templates', 'pattern-textbook.md');
  const templateFile = fs.readFileSync(templatePath, 'utf-8');
  // The template file carries explanatory prose and a worked <guidelines> example around
  // the real body — only the text between <template> and </template> is the file shape
  // to render; the rest would otherwise be mistaken for extra content past '## ELI5'.
  const openTag = '<template>';
  const closeTag = '</template>';
  const openIdx = templateFile.indexOf(openTag);
  const closeIdx = templateFile.indexOf(closeTag);
  if (openIdx === -1 || closeIdx === -1) {
    core.error(`"${templatePath}" has no <template>...</template> block`);
  }
  const tmplContent = templateFile
    .slice(openIdx + openTag.length, closeIdx)
    .replace(/^\n+/, '')
    .replace(/\n+$/, '') + '\n';

  const catalogPatterns = core.readJson(paths.catalogPatternsPath(), { patterns: {} }).patterns || {};

  let patternList;
  if (pattern) {
    core.assertSlug(pattern, 'pattern');
    if (!catalogPatterns[pattern]) {
      core.error('unknown pattern "' + pattern + '" — not present in catalog/patterns.json');
    }
    patternList = [pattern];
  } else {
    patternList = Object.keys(catalogPatterns).filter((p) => catalogPatterns[p].tier === 1);
  }

  const today = new Date().toISOString().slice(0, 10);
  const created = [];
  const skipped = [];
  const invalid = [];
  const toWrite = [];

  for (const p of patternList) {
    const dest = paths.patternTextbookPath(p);
    // Never overwrite — a textbook is accumulated user understanding and the stub is
    // worthless by comparison. --force-content does NOT change this; there is no flag
    // that overwrites an existing textbook.
    if (fs.existsSync(dest)) {
      skipped.push({ pattern: p, created: false, reason: 'exists' });
      continue;
    }

    const name = catalogPatterns[p].name;
    // Deterministic placeholder prose — a templating step, not a judgment step. The first
    // lecture against the pattern is where real teaching content lands.
    const stub = (label) => `${name}: stub pending the first lecture against this pattern (${label}).`;

    const rendered = fillTemplate(tmplContent, {
      PATTERN: p,
      PATTERN_NAME: name,
      DATE: today,
      WHAT_IS: stub('what is'),
      RECOGNITION: stub('how to recognise it'),
      SEED_TAKEAWAY:
        `${stub('takeaway 1')}\n` +
        `- ${stub('takeaway 2')}\n` +
        `- ${stub('takeaway 3')}`,
      TLDR: stub('tl;dr'),
      ELI5: stub('eli5'),
    });

    const validation = markdown.validateContent(rendered, dest);
    if (!validation.valid) {
      invalid.push({ pattern: p, created: false, reason: 'invalid', findings: validation.findings });
      continue;
    }

    toWrite.push({ pattern: p, dest, content: rendered });
  }

  core.withStateLock(paths.stateDir(), () => {
    for (const item of toWrite) {
      core.atomicWriteFileSync(item.dest, item.content);
      created.push({ pattern: item.pattern, created: true });
    }
  });

  if (invalid.length > 0) {
    process.exitCode = 1;
  }

  core.output({ template: templatePath, total: patternList.length, created, skipped, invalid }, raw);
}

module.exports = {
  mergeTextbook,
  cmdTextbookMerge,
  cmdTextbookInitStubs,
};
