/**
 * Catalog — resolves a free-form reference (list+number, slug, title, pattern,
 * or LeetCode URL) to exactly one catalog record, and writes new
 * records after user approval of the curated grader-anchor fields.
 *
 * Storage is sharded one file per pattern under catalog/problems/<pattern>.json
 * — findRecord() never concatenates all shards into memory at once
 * (loading the whole catalog into context breaks down at ~60-80 problems).
 */

const fs = require('fs');
const path = require('path');
const paths = require('./paths.cjs');
const { error, output, atomicWriteFileSync, assertSlug, assertEnum, readJson } = require('./core.cjs');

// ─── Helpers ───────────────────────────────────────────────────────────────

function slugifyPatternName(name) {
  return name
    .toLowerCase()
    .trim()
    .replace(/&/g, '-')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-+/g, '-');
}

function listProblemShardFiles() {
  const dir = path.join(paths.catalogDir(), 'problems');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
}

/**
 * Internal helper used by the slug and title resolution rules, and by
 * scaffold.cjs. Reads shard files one at a time and stops at the first hit —
 * never loads every shard into memory for a single lookup.
 */
function findRecord(slug) {
  for (const file of listProblemShardFiles()) {
    const shardPath = path.join(paths.catalogDir(), 'problems', file);
    const shard = readJson(shardPath, { problems: {} });
    if (shard.problems && shard.problems[slug]) {
      return shard.problems[slug];
    }
  }
  return null;
}

function findRecordByTitle(title) {
  const normalized = title.toLowerCase().replace(/[^a-z0-9]+/g, '');
  for (const file of listProblemShardFiles()) {
    const shardPath = path.join(paths.catalogDir(), 'problems', file);
    const shard = readJson(shardPath, { problems: {} });
    for (const rec of Object.values(shard.problems || {})) {
      const recNormalized = (rec.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (recNormalized === normalized) return rec;
    }
  }
  return null;
}

function findProblemsForPattern(pattern) {
  const shardPath = paths.catalogProblemsPath(pattern);
  const shard = readJson(shardPath, { problems: {} });
  return Object.keys(shard.problems || {});
}

// ─── Query ─────────────────────────────────────────────────────────────────

function cmdCatalogQuery(args, raw) {
  const refIdx = args.indexOf('--ref');
  let ref = null;
  if (refIdx !== -1) {
    const tokens = [];
    for (let i = refIdx + 1; i < args.length; i++) {
      if (args[i].startsWith('--')) break;
      tokens.push(args[i]);
    }
    ref = tokens.length > 0 ? tokens.join(' ') : null;
  }
  if (!ref) error('Usage: catalog query --ref "<free-form>"');

  const trimmed = ref.trim();

  // Rule 1: list + number — e.g. "blind75 #1", "blind75 1".
  const listMatch = trimmed.match(/^([a-z0-9]+)\s*#?\s*(\d+)$/i);
  if (listMatch) {
    const listName = listMatch[1].toLowerCase();
    const index = parseInt(listMatch[2], 10);
    assertSlug(listName, 'list name');
    const listPath = paths.catalogListPath(listName);
    if (fs.existsSync(listPath)) {
      const list = readJson(listPath, { slugs: [] });
      const slugs = list.slugs || [];
      if (index >= 1 && index <= slugs.length) {
        const slug = slugs[index - 1];
        const record = findRecord(slug);
        if (record) {
          output({ found: true, matched_by: 'list', list: listName, index, ...record }, raw);
          return;
        }
        // Listed but not yet authored: route to katana-catalog-builder
        // instead of misreporting the index as out of range.
        output({
          found: false,
          ref,
          slug,
          list: listName,
          index,
          suggested_pattern: (list.pattern_of || {})[slug] || null,
          url: `https://leetcode.com/problems/${slug}/`,
          reason: `${listName} #${index} is ${slug}, which has no catalog record yet`,
          suggest_author: true,
        }, raw);
        return;
      }
      output({
        found: false,
        ref,
        reason: `${listName} has ${slugs.length} entries; #${index} is out of range`,
      }, raw);
      return;
    }
  }

  // Rule 2: LeetCode URL.
  const urlMatch = trimmed.match(/leetcode\.com\/problems\/([a-z0-9-]+)/i);
  if (urlMatch) {
    const slug = urlMatch[1].toLowerCase();
    const record = findRecord(slug);
    if (record) {
      output({ found: true, matched_by: 'url', ...record }, raw);
      return;
    }
    output({ found: false, ref, reason: `no catalog record for ${slug}`, suggest_author: true }, raw);
    return;
  }

  // Rule 3: exact slug.
  const slugCandidate = trimmed.toLowerCase();
  if (/^[a-z0-9-]+$/.test(slugCandidate)) {
    const record = findRecord(slugCandidate);
    if (record) {
      output({ found: true, matched_by: 'slug', ...record }, raw);
      return;
    }
  }

  // Rule 4: pattern name — slugified ref is a key in catalog/patterns.json.
  const patternSlug = slugifyPatternName(trimmed);
  const patterns = readJson(paths.catalogPatternsPath(), { patterns: {} }).patterns || {};
  if (patterns[patternSlug]) {
    const problems = findProblemsForPattern(patternSlug);
    output({
      found: true,
      matched_by: 'pattern',
      pattern: patternSlug,
      pattern_name: patterns[patternSlug].name,
      problems,
    }, raw);
    return;
  }

  // Rule 5: title — case-insensitive, punctuation-insensitive.
  const byTitle = findRecordByTitle(trimmed);
  if (byTitle) {
    output({ found: true, matched_by: 'title', ...byTitle }, raw);
    return;
  }

  output({ found: false, ref, reason: `no catalog record matches "${ref}"`, suggest_author: true }, raw);
}

// ─── Upsert ────────────────────────────────────────────────────────────────

const REQUIRED_FIELDS = [
  'slug', 'title', 'difficulty', 'patterns', 'url', 'restatement',
  'signature', 'optimal_time', 'optimal_space', 'required_edge_cases',
  'common_wrong_approaches',
];

function cmdCatalogUpsert(args, raw) {
  const slugIdx = args.indexOf('--slug');
  const jsonIdx = args.indexOf('--json');
  const slug = slugIdx !== -1 ? args[slugIdx + 1] : null;
  const jsonStr = jsonIdx !== -1 ? args[jsonIdx + 1] : null;
  if (!slug || !jsonStr) error('Usage: catalog upsert --slug <slug> --json \'<record>\'');

  assertSlug(slug, 'slug');

  let record;
  try {
    record = JSON.parse(jsonStr);
  } catch (err) {
    error('Invalid --json payload: ' + err.message);
  }

  if (record.slug !== slug) {
    error('catalog record "slug" field must match --slug (' + slug + ')');
  }

  const missing = REQUIRED_FIELDS.filter((f) => {
    const v = record[f];
    if (v === undefined || v === null) return true;
    if (typeof v === 'string' && v.trim() === '') return true;
    if (Array.isArray(v) && v.length === 0) return true;
    return false;
  });
  if (missing.length > 0) {
    error(
      'catalog record is missing required field(s): ' + missing.join(', ') +
      '. Curated fields are what the grader anchors to - a missing value silently ' +
      'corrupts every later verdict on this problem.'
    );
  }

  if (!Array.isArray(record.required_edge_cases) || record.required_edge_cases.length < 3) {
    error('catalog record is missing required field(s): required_edge_cases (need at least 3 entries).');
  }
  if (!Array.isArray(record.common_wrong_approaches) || record.common_wrong_approaches.length < 2) {
    error('catalog record is missing required field(s): common_wrong_approaches (need at least 2 entries).');
  }

  assertEnum(record.difficulty, ['easy', 'medium', 'hard'], 'difficulty');

  if (!Array.isArray(record.patterns) || record.patterns.length === 0) {
    error('catalog record "patterns" must be a non-empty array');
  }
  const knownPatterns = readJson(paths.catalogPatternsPath(), { patterns: {} }).patterns || {};
  for (const p of record.patterns) {
    assertSlug(p, 'pattern');
    if (!knownPatterns[p]) {
      error('unknown pattern "' + p + '" — add it to catalog/patterns.json first');
    }
  }

  // No verbatim statements, enforced at the data layer: reject suspected verbatim statement text.
  const restatement = record.restatement || '';
  const looksLikeStatement =
    restatement.length > 600 ||
    restatement.includes('Example 1:') ||
    restatement.includes('Example 2:') ||
    restatement.includes('Explanation:') ||
    (restatement.includes('Input:') && restatement.includes('Output:'));
  if (looksLikeStatement) {
    error(
      'restatement looks like a pasted problem statement. It must be Katana own 1-3 sentence ' +
      'gist generated from the structured fields (no verbatim third-party problem text).'
    );
  }

  // Write the shard for patterns[0], merging the record into the existing
  // problems map. Read-merge-write, never whole-shard regeneration.
  const primaryPattern = record.patterns[0];
  const shardPath = paths.catalogProblemsPath(primaryPattern);
  const shard = readJson(shardPath, { version: 1, pattern: primaryPattern, problems: {} });
  shard.problems = shard.problems || {};
  shard.problems[slug] = record;
  atomicWriteFileSync(shardPath, JSON.stringify(shard, null, 2) + '\n');

  const listsUpdated = [];
  if (record.lists && typeof record.lists === 'object') {
    for (const listName of Object.keys(record.lists)) {
      assertSlug(listName, 'list name');
      const listPath = paths.catalogListPath(listName);
      const list = readJson(listPath, { version: 1, list: listName, slugs: [] });
      list.slugs = list.slugs || [];
      if (!list.slugs.includes(slug)) {
        list.slugs.push(slug);
        atomicWriteFileSync(listPath, JSON.stringify(list, null, 2) + '\n');
        listsUpdated.push(listName);
      }
    }
  }

  output({ upserted: slug, shard: shardPath, lists_updated: listsUpdated }, raw);
}

// ─── Patterns ──────────────────────────────────────────────────────────────

function cmdCatalogPatterns(raw) {
  const patterns = readJson(paths.catalogPatternsPath(), {}).patterns || {};
  output(patterns, raw);
}

/** Every catalog record, in shard order (patterns as the shard files list them). */
function allRecords() {
  const out = [];
  for (const file of listProblemShardFiles()) {
    const shard = readJson(path.join(paths.catalogDir(), 'problems', file), { problems: {} });
    for (const r of Object.values(shard.problems || {})) if (r && r.slug) out.push(r);
  }
  return out;
}

module.exports = {
  allRecords,
  cmdCatalogQuery,
  cmdCatalogUpsert,
  cmdCatalogPatterns,
  findRecord,
};
