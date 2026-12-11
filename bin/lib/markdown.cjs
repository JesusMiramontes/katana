/**
 * Markdown — the five-H2 section-contract scanner shared by `validate-md` and
 * the (plan 02-04) textbook merge. LECT-07, D-09.
 *
 * A general Markdown AST (remark/mdast) would correctly parse CommonMark, but
 * it means `package.json` and `node_modules` in a repo that is zero-dependency
 * by design — see `katana/references/md-section-contract.md`. The contract
 * this module enforces is narrow (exactly five ATX H2s, in order, under a
 * per-file-class line budget), so a ~150-line scanner with fenced-code and
 * frontmatter awareness covers it completely. And if the validator and the
 * textbook merger each rolled their own scanner, they could disagree about
 * where a section starts or what is over budget — the single must-have this
 * plan exists to satisfy. So there is exactly one scanner (`scanSections`)
 * and exactly one finding-emitter (`validateContent`), and both callers use
 * them unchanged.
 */

const fs = require('fs');
const path = require('path');
const core = require('./core.cjs');
const paths = require('./paths.cjs');
const { OUTCOME_TYPES } = require('./state.cjs');
const { VERDICTS } = require('./maven.cjs');

// ─── The five sections (single source of truth) ────────────────────────────

const SECTIONS = Object.freeze(['What is?', 'Info', 'Key takeaways', 'TL;DR', 'ELI5']);

// The Key takeaways bullet range per file class, from
// katana/references/md-section-contract.md's budget table. EXPORTED because
// bin/lib/textbook.cjs needs the pattern-textbook max to decide whether a new
// takeaway bullet fits BEFORE it renders the merge (its `takeaway_skipped:
// 'cap-reached'` result). A second hardcoded 12 in textbook.cjs is how the
// merger and the validator come to disagree about the cap — the same class of
// defect the shared scanner and the shared finding-emitter exist to prevent,
// one level down.
const TAKEAWAY_CAP = Object.freeze({
  'problem-note': Object.freeze({ min: 3, max: 6 }),
  'reference': Object.freeze({ min: 3, max: 6 }),
  'pattern-textbook': Object.freeze({ min: 3, max: 12 }),
  'progress-report': Object.freeze({ min: 3, max: 6 }),
});

// The Info-section budgets per file class (md-section-contract.md's table).
// `info` is the flat/total cap (null = no total cap); `infoSubsection` is the
// per-`###`-sub-section cap (null = no sub-sections are expected/measured).
const BUDGETS = Object.freeze({
  'problem-note': Object.freeze({ whatIs: 3, info: 40, infoSubsection: null, tldr: 4, eli5: 4 }),
  'reference': Object.freeze({ whatIs: 3, info: 80, infoSubsection: 36, tldr: 4, eli5: 4 }),
  'pattern-textbook': Object.freeze({ whatIs: 3, info: null, infoSubsection: 8, tldr: 4, eli5: 4 }),
  'progress-report': Object.freeze({ whatIs: 3, info: 40, infoSubsection: null, tldr: 4, eli5: 4 }),
});

// ─── classifyPath — the ### Applicability exclusion set, quoted by name ────

// Mirrors katana/references/md-section-contract.md's ### Applicability
// exempt list, by name, so classification and the written contract cannot
// drift apart. Each predicate tests a forward-slash-normalised absolute path.
const EXEMPT_TESTS = Object.freeze([
  (p) => /\/katana\/workflows\/[^/]+\.md$/.test(p),               // XML orchestrator instructions
  (p) => /\/\.claude\//.test(p),                                   // skills/agents, shape fixed by Claude Code
  (p) => /\/katana\/templates\/[^/]+\.md$/.test(p),                // a template's body IS a contract
  (p) => /\/katana\/fixtures\//.test(p),                           // hand-written calibration inputs
  (p) => path.basename(p) === 'README.md',
  (p) => path.basename(p) === 'CLAUDE.md',
  (p) => /\/\.planning\//.test(p),                                 // local-only GSD planning dir (gitignored)
  (p) => /\/catalog\//.test(p),                                    // hand-authored catalog data
  (p) => /\/hooks\//.test(p),
  (p) => /\/bin\//.test(p),
]);

function classifyPath(absPath) {
  // TRAP: match against the repo-root-relative path, not the raw absolute
  // path. A GSD executor worktree lives at <repoRoot>/.claude/worktrees/<id>,
  // so every file's absolute path contains a literal "/.claude/" segment as
  // an ANCESTOR of the worktree root — which used to make every single file
  // (including every katana/references/*.md) misclassify as exempt via the
  // `.claude/` predicate below. Stripping repoRoot() first means the
  // predicates only ever see the path *inside* this checkout.
  const normalized = absPath.split(path.sep).join('/');
  const root = paths.repoRoot().split(path.sep).join('/');
  const p = normalized.startsWith(root + '/') ? normalized.slice(root.length) : normalized;
  if (EXEMPT_TESTS.some((test) => test(p))) {
    return { governed: false, fileClass: 'exempt' };
  }
  if (/\/knowledge\/patterns\/.*\.md$/.test(p)) {
    return { governed: true, fileClass: 'pattern-textbook' };
  }
  if (/\/knowledge\/problems\/.*\.md$/.test(p)) {
    return { governed: true, fileClass: 'problem-note' };
  }
  if (/\/knowledge\/progress\.md$/.test(p)) {
    return { governed: true, fileClass: 'progress-report' };
  }
  if (/\/katana\/references\/.*\.md$/.test(p)) {
    return { governed: true, fileClass: 'reference' };
  }
  return { governed: false, fileClass: 'exempt' };
}

// ─── scanSections — the one scanner, fence-aware and frontmatter-aware ─────

function scanSections(raw) {
  // TRAP: CRLF line endings occur in hand-edited files; normalise first.
  const text = raw.replace(/\r\n/g, '\n');
  const lines = text.split('\n');

  let i = 0;
  // TRAP: YAML frontmatter — strip a leading `---` ... `---` block so its
  // closing delimiter is never read as a setext H2.
  if (lines[0] === '---') {
    i = 1;
    while (i < lines.length && lines[i] !== '---') i++;
    i++; // past the closing delimiter
  }

  const headings = []; // { title, line } — 1-based line numbers
  const h3 = [];        // { title, line }
  const setextH2 = [];  // line numbers of illegal setext H2s
  let fence = null;     // the opening fence string, or null

  for (; i < lines.length; i++) {
    const line = lines[i];

    // TRAP: fenced code blocks — a `##` inside a fence is not a heading.
    // Track both ``` and ~~~; the closer must be the same character and at
    // least as long as the opener.
    const fenceMatch = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) {
        fence = null;
      }
      continue; // everything inside a fence is content, never a heading
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      continue;
    }

    // TRAP: ATX trailing hashes/whitespace — tolerate `## Info ##`, trailing
    // spaces, while excluding `###` and deeper.
    if (!/^###/.test(line)) {
      const atx = /^##[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
      if (atx) headings.push({ title: atx[1], line: i + 1 });
    } else if (!/^####/.test(line)) {
      const atxH3 = /^###[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
      if (atxH3) h3.push({ title: atxH3[1], line: i + 1 });
    }

    // TRAP: setext headings — a line of only `-` directly under non-blank
    // text is a CommonMark H2, invisible to an ATX-only scanner.
    if (/^[ \t]{0,3}-+[ \t]*$/.test(line) && i > 0 && lines[i - 1].trim() !== '') {
      setextH2.push(i + 1);
    }
  }

  return { lines, headings, h3, setextH2 };
}

// ─── Section range + non-blank/bullet counting (the contract's own rule) ──

/**
 * Non-blank line count strictly between `startLine` (1-based, the heading
 * line itself) and `endLineExclusive` (1-based line of the next heading of
 * same-or-higher level, or null for EOF). Implements exactly, and only, the
 * rule stated in katana/references/md-section-contract.md's
 * "### The line-counting rule" — if the two disagree, that file is the
 * specification and this function is the bug.
 */
function countNonBlank(lines, startLine, endLineExclusive) {
  const startIdx = startLine; // first content line's 0-based index
  const endIdx = endLineExclusive != null ? endLineExclusive - 1 : lines.length;
  let count = 0;
  for (let idx = startIdx; idx < endIdx; idx++) {
    if (lines[idx] !== undefined && lines[idx].trim() !== '') count++;
  }
  return count;
}

function countBullets(lines, startLine, endLineExclusive) {
  const startIdx = startLine;
  const endIdx = endLineExclusive != null ? endLineExclusive - 1 : lines.length;
  let count = 0;
  for (let idx = startIdx; idx < endIdx; idx++) {
    const line = lines[idx];
    if (line === undefined) continue;
    const trimmed = line.replace(/^[ \t]+/, '');
    if (trimmed[0] === '-' || trimmed[0] === '*' || trimmed[0] === '+') count++;
  }
  return count;
}

/** The 1-based line of the next heading after `line` in `headingsByLine`, or null for EOF. */
function nextHeadingLine(headingsByLine, line) {
  const idx = headingsByLine.findIndex((h) => h.line === line);
  if (idx === -1 || idx === headingsByLine.length - 1) return null;
  return headingsByLine[idx + 1].line;
}

// ─── validateContent — the single finding-emitter in the repo ─────────────

/**
 * Judge the string `raw` AS IF it already lived at `destPath` — classifying
 * by `destPath`, never by anything on disk. This is what lets `--promote`
 * validate a scratch candidate before it is written, and what lets plan
 * 02-04's `mergeTextbook` validate an in-memory merged string. Exporting
 * `validateContent` (not just `validateMarkdown`) is not a convenience: if
 * the merger re-implemented budget checking and finding emission, the
 * validator and the merger could disagree about what is over budget, which
 * negates this plan's own must-have.
 *
 * The verdict lives in the returned payload, never in an exception or exit
 * code. The worst failure here is a false `valid: true` on a governed file
 * (the same convention bin/lib/maven.cjs's verdict mapping documents).
 */
// A deliberately minimal frontmatter reader — only flat `key: value` lines, with the
// 1-based line number each came from, for FRONTMATTER_ENUM's finding.line. Not the full
// patterns-array-aware parser bin/lib/knowledge.cjs owns; this module has no reason to
// duplicate that one, and importing it would create a markdown.cjs -> knowledge.cjs ->
// markdown.cjs cycle.
function parseFlatFrontmatter(raw) {
  const text = String(raw).replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  if (lines[0] !== '---') return null;
  let closeIdx = 1;
  while (closeIdx < lines.length && lines[closeIdx] !== '---') closeIdx++;
  if (closeIdx >= lines.length) return null;
  const fm = {};
  for (let i = 1; i < closeIdx; i++) {
    const m = /^(\w+):\s*(.*)$/.exec(lines[i]);
    if (m) fm[m[1]] = { value: m[2].trim(), line: i + 1 };
  }
  return fm;
}

function validateContent(raw, destPath) {
  const { governed, fileClass } = classifyPath(destPath);

  if (!governed) {
    return { path: destPath, governed: false, file_class: fileClass, valid: true, findings: [] };
  }

  const { lines, headings, h3, setextH2 } = scanSections(raw);
  const findings = [];

  for (const ln of setextH2) {
    findings.push({
      code: 'SETEXT_H2',
      line: ln,
      detail: "'---' under text is a setext H2; use '***' as a separator",
    });
  }

  // Match each found H2 against the canonical SECTIONS list: exact,
  // case-insensitive-but-not-exact (SECTION_SPELLING), or neither (EXTRA_H2).
  const matched = []; // { title, line, canonicalIndex }
  for (const h of headings) {
    const exactIdx = SECTIONS.indexOf(h.title);
    if (exactIdx !== -1) {
      matched.push({ title: h.title, line: h.line, canonicalIndex: exactIdx });
      continue;
    }
    const ciIdx = SECTIONS.findIndex((s) => s.toLowerCase() === h.title.toLowerCase());
    if (ciIdx !== -1) {
      findings.push({
        code: 'SECTION_SPELLING',
        line: h.line,
        detail: `'## ${h.title}' does not exactly match '## ${SECTIONS[ciIdx]}'`,
      });
      matched.push({ title: h.title, line: h.line, canonicalIndex: ciIdx });
    } else {
      findings.push({
        code: 'EXTRA_H2',
        line: h.line,
        detail: `'## ${h.title}' is not one of the five section titles`,
      });
    }
  }

  // MISSING_SECTION — a canonical title with no matching H2 at all.
  const presentCanonical = new Set(matched.map((m) => m.canonicalIndex));
  SECTIONS.forEach((title, idx) => {
    if (!presentCanonical.has(idx)) {
      findings.push({ code: 'MISSING_SECTION', line: 0, detail: `'## ${title}' is missing` });
    }
  });

  // SECTION_ORDER — matched sections, in file order, must be non-decreasing
  // by canonical index.
  const orderedMatched = matched.slice().sort((a, b) => a.line - b.line);
  for (let k = 1; k < orderedMatched.length; k++) {
    if (orderedMatched[k].canonicalIndex < orderedMatched[k - 1].canonicalIndex) {
      findings.push({
        code: 'SECTION_ORDER',
        line: orderedMatched[k].line,
        detail: `found '## ${orderedMatched[k].title}' before '## ${orderedMatched[k - 1].title}'`,
      });
    }
  }

  // Everything below needs a heading line to bound a range — only possible
  // for sections that were actually found (MISSING_SECTION already fired).
  const headingsByLine = headings.slice().sort((a, b) => a.line - b.line);
  const byCanonical = {};
  for (const m of matched) {
    // First occurrence wins if a title repeats — a repeat is already an
    // EXTRA_H2/SECTION_SPELLING elsewhere, not this function's job to dedupe.
    if (byCanonical[m.canonicalIndex] === undefined) byCanonical[m.canonicalIndex] = m;
  }

  const budgets = BUDGETS[fileClass];
  const cap = TAKEAWAY_CAP[fileClass];

  const whatIs = byCanonical[0];
  const info = byCanonical[1];
  const keyTakeaways = byCanonical[2];
  const tldr = byCanonical[3];
  const eli5 = byCanonical[4];

  function checkSimpleSection(sectionHeading, budgetLines, label) {
    if (!sectionHeading) return;
    const end = nextHeadingLine(headingsByLine, sectionHeading.line);
    const count = countNonBlank(lines, sectionHeading.line, end);
    if (count === 0) {
      findings.push({ code: 'EMPTY_SECTION', line: sectionHeading.line, detail: `'## ${sectionHeading.title}' has no content` });
    } else if (budgetLines != null && count > budgetLines) {
      findings.push({
        code: 'BUDGET',
        line: sectionHeading.line,
        detail: `${label} is ${count} non-blank lines, budget ${budgetLines}`,
      });
    }
  }

  checkSimpleSection(whatIs, budgets.whatIs, "'## What is?'");
  checkSimpleSection(tldr, budgets.tldr, "'## TL;DR'");
  checkSimpleSection(eli5, budgets.eli5, "'## ELI5'");

  // Info: EMPTY_SECTION, optional total BUDGET, and per-### sub-section BUDGET.
  if (info) {
    const infoEnd = nextHeadingLine(headingsByLine, info.line);
    const infoCount = countNonBlank(lines, info.line, infoEnd);
    if (infoCount === 0) {
      findings.push({ code: 'EMPTY_SECTION', line: info.line, detail: "'## Info' has no content" });
    } else if (budgets.info != null && infoCount > budgets.info) {
      findings.push({
        code: 'BUDGET',
        line: info.line,
        detail: `'## Info' is ${infoCount} non-blank lines, budget ${budgets.info}`,
      });
    }

    if (budgets.infoSubsection != null) {
      const infoEndLine1Based = infoEnd; // null = EOF
      const subsInInfo = h3.filter(
        (s) => s.line > info.line && (infoEndLine1Based == null || s.line < infoEndLine1Based)
      );
      const h3ByLine = subsInInfo.slice().sort((a, b) => a.line - b.line);
      for (let j = 0; j < h3ByLine.length; j++) {
        const sub = h3ByLine[j];
        const subEnd = j + 1 < h3ByLine.length ? h3ByLine[j + 1].line : infoEndLine1Based;
        const subCount = countNonBlank(lines, sub.line, subEnd);
        if (subCount > budgets.infoSubsection) {
          findings.push({
            code: 'BUDGET',
            line: sub.line,
            detail: `### ${sub.title} is ${subCount} non-blank lines, budget ${budgets.infoSubsection}`,
          });
        }
      }
    }
  }

  // Key takeaways: EMPTY_SECTION and TAKEAWAY_COUNT, read from TAKEAWAY_CAP —
  // never restated as a literal here.
  if (keyTakeaways) {
    const end = nextHeadingLine(headingsByLine, keyTakeaways.line);
    const bulletCount = countBullets(lines, keyTakeaways.line, end);
    if (bulletCount === 0) {
      findings.push({ code: 'EMPTY_SECTION', line: keyTakeaways.line, detail: "'## Key takeaways' has no content" });
    } else if (bulletCount < cap.min || bulletCount > cap.max) {
      findings.push({
        code: 'TAKEAWAY_COUNT',
        line: keyTakeaways.line,
        detail: `'## Key takeaways' has ${bulletCount} bullets, must be ${cap.min} to ${cap.max}`,
      });
    }
  }

  if (fileClass === 'problem-note') {
    const fm = parseFlatFrontmatter(raw);
    if (fm) {
      if (fm.outcome && !OUTCOME_TYPES.includes(fm.outcome.value)) {
        findings.push({
          code: 'FRONTMATTER_ENUM',
          line: fm.outcome.line,
          detail: `frontmatter 'outcome: ${fm.outcome.value}' is not one of: ${OUTCOME_TYPES.join(', ')}`,
        });
      }
      if (fm.verdict && !VERDICTS.includes(fm.verdict.value)) {
        findings.push({
          code: 'FRONTMATTER_ENUM',
          line: fm.verdict.line,
          detail: `frontmatter 'verdict: ${fm.verdict.value}' is not one of: ${VERDICTS.join(', ')}`,
        });
      }
    }
  }

  if (fileClass === 'pattern-textbook') {
    const PERSONAL_PRONOUN_RE = /\b(i|i'm|i've|i'll|my|mine|you|you're|you've|you'll|your|yours)\b/i;
    const MISTAKE_WORD_RE = /\b(mistake|mistakes|forgot|forgets|wrong|bug|bugs|missed|misses|error|errors)\b/i;
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      if (line === undefined) continue;
      if (PERSONAL_PRONOUN_RE.test(line) && MISTAKE_WORD_RE.test(line)) {
        findings.push({
          code: 'PERSONAL_PHRASING',
          line: idx + 1,
          detail: `line reads as a personally-attributed mistake ("${line.trim()}") — generalize as a trap, e.g. "Common trap: ..."`,
        });
      }
    }
  }

  return {
    path: destPath,
    governed: true,
    file_class: fileClass,
    valid: findings.length === 0,
    findings,
  };
}

/** Four-line wrapper: exempt short-circuits, otherwise read + delegate. No finding-emission logic lives here. */
function validateMarkdown(absPath) {
  const { governed, fileClass } = classifyPath(absPath);
  if (!governed) {
    return { path: absPath, governed: false, file_class: fileClass, valid: true, findings: [] };
  }
  const raw = fs.readFileSync(absPath, 'utf-8');
  return validateContent(raw, absPath);
}

// ─── cmdValidateMd — the CLI entry point (sole core.output caller) ─────────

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

function isContainedIn(baseDir, absPath) {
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

/** Resolve a CLI-supplied path to absolute, requiring containment in repoRoot() or dataRepo() (T-02-01). */
function resolveGovernedPath(inputPath) {
  const abs = path.isAbsolute(inputPath) ? inputPath : path.resolve(process.cwd(), inputPath);
  const root = paths.repoRoot();
  if (isContainedIn(root, abs)) {
    return paths.resolveUnder(root, path.relative(root, abs));
  }
  // Not under the repo root — the only other legitimate location is the
  // private data repo (scratch candidates, knowledge/* destinations).
  const dataRepoDir = paths.dataRepo();
  if (isContainedIn(dataRepoDir, abs)) {
    return paths.resolveUnder(dataRepoDir, path.relative(dataRepoDir, abs));
  }
  core.error('path escapes ' + root + ' and ' + dataRepoDir);
}

function cmdValidateMd(args, raw) {
  const { promote, to } = parseNamedArgs(args, ['promote', 'to']);

  if (promote !== null) {
    if (to === null) {
      core.error('Usage: validate-md --promote <scratch path> --to <dest path>');
    }
    const scratchAbs = resolveGovernedPath(promote);
    const destAbs = resolveGovernedPath(to);
    if (!fs.existsSync(scratchAbs)) {
      core.error('No such scratch file: ' + scratchAbs);
    }
    const content = fs.readFileSync(scratchAbs, 'utf-8');
    const validation = validateContent(content, destAbs);
    if (!validation.governed) {
      core.error('promote destination is not a governed knowledge path: ' + destAbs);
    }
    if (validation.valid) {
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      core.atomicWriteFileSync(destAbs, content);
      core.output({ ...validation, promoted: true, dest: destAbs }, raw);
    } else {
      process.exitCode = 1;
      core.output({ ...validation, promoted: false, dest: destAbs }, raw);
    }
    return;
  }

  const inputPath = args[1];
  if (!inputPath) {
    core.error('Usage: validate-md <path>');
  }
  const abs = resolveGovernedPath(inputPath);
  if (!fs.existsSync(abs)) {
    core.error('No such file: ' + abs);
  }
  core.output(validateMarkdown(abs), raw);
}

module.exports = {
  SECTIONS,
  TAKEAWAY_CAP,
  scanSections,
  classifyPath,
  validateContent,
  validateMarkdown,
  cmdValidateMd,
};
