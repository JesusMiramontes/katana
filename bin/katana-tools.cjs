#!/usr/bin/env node

/**
 * katana-tools — CLI dispatcher for Katana's deterministic layer.
 *
 * This usage block is the spec: plans 02 (session, state, hints), 03 (catalog,
 * scaffold, test) and 04 (env) implement the leaf functions named below, each
 * in its own bin/lib/<noun>.cjs module, required lazily per dispatcher case so
 * those plans can land independently without editing this file.
 *
 * Usage: node bin/katana-tools.cjs <noun> <verb> [args] [--raw] [--pick <dot.path>]
 *
 * The authoritative noun/verb surface is the HELP constant below; run --help.
 *
 * `session checkpoint`'s flags are authoritative and complete: --patterns,
 * --last-test and --files are part of the contract, not plan-02 extras.
 * --files takes a JSON object {"solution":"<abs path>","test":"<abs path>"} and
 * is the only writer of current.json.files; without it the hint gate's
 * solution_mtime evidence kind can never fire and the resume brief's files
 * field is always empty. `scaffold problem` returns those two paths but never
 * writes state — the orchestrator passes them through to `session checkpoint`.
 */

// Node floor, checked before any require of ./lib/* — the environment doctor
// cannot report on the runtime it needs in order to run.
{
  const major = Number(process.versions.node.split('.')[0]);
  if (!Number.isFinite(major) || major < 22) {
    process.stderr.write('Katana needs Node >= 22, you have ' + process.versions.node + '.\n');
    process.exit(1);
  }
}

const path = require('path');
const { error, output, setPick } = require('./lib/core.cjs');

// The CLI surface, hand-maintained. Deliberately not derived from the dispatch
// switch: introspecting it would be a riskier refactor than a drift test.
// test/cli-surface.test.cjs asserts this table and the dispatcher agree in both
// directions, so a new verb without an entry here fails the suite.
const HELP = {
  paths:               [{ verb: 'show',          description: 'print every resolved path (data repo, state, practice, knowledge)' }],
  init:                [{ verb: 'session',       description: 'open a session: write current.json and return the orientation brief' }],
  session:             [{ verb: 'resume',        description: 'report where the in-progress session stands, read from disk' },
                        { verb: 'checkpoint',    description: 'merge session position (state, problem, mode, files, follow-up answer) into current.json' },
                        { verb: 'complete-step', description: 'mark one step token complete on the current session' },
                        { verb: 'archive',       description: 'move the finished session out of state/session into state/sessions' }],
  state:               [{ verb: 'append',        description: 'append one event to events.jsonl (closed event vocabulary); --standalone ignores the open session' },
                        // --session-stats was already accepted by cmdStateRead's own usage string;
                        // this HELP description previously omitted it.
                        { verb: 'read',          description: 'read a projection: --problem <slug> | --patterns | --due | --session-stats' },
                        { verb: 'recompute',     description: 'rebuild mastery.json by replaying events.jsonl' }],
  hint:                [{ verb: 'show',          description: 'report the current hint rung and its ceiling' },
                        { verb: 'can-raise',     description: 'answer whether the ceiling permits a deeper hint' },
                        { verb: 'raise',         description: 'raise the on-disk hint rung by one' },
                        { verb: 'reset',         description: 'reset the hint rung for a new attempt' }],
  catalog:             [{ verb: 'query',         description: 'resolve a problem reference to its catalog record' },
                        { verb: 'upsert',        description: 'insert or replace one authored catalog record' },
                        { verb: 'patterns',      description: 'list every pattern the catalog knows' }],
  scaffold:            [{ verb: 'problem',       description: 'materialize the Maven solution and test files for one problem' }],
  test:                [{ verb: '',              description: 'run the problem test class through Maven and return the verdict; --followup <id> runs a follow-up class, --standalone ignores the open session' }],
  'validate-md':       [{ verb: '',              description: 'validate a markdown file against the five-section contract; --promote to write' }],
  'repair-frontmatter':[{ verb: '',              description: 'rewrite note frontmatter from the event log; optional --problem <slug>' }],
  textbook:            [{ verb: 'merge',         description: 'merge a lecturer-written section into a pattern textbook' },
                        { verb: 'init-stubs',    description: 'create empty pattern textbook stubs' }],
  knowledge:           [{ verb: 'index',         description: 'regenerate the knowledge index from the event log' }],
  cost:                [{ verb: 'join',           description: 'join recorded Claude Code session ids to transcript token totals, read-only' }],
  calibration:         [{ verb: 'aggregate',      description: 'build agreement and accuracy tables from saved reviewer run files' }],
  record:              [{ verb: 'commit',        description: 'stage and commit the problem in the data repo' },
                        { verb: 'init',          description: 'create the data repo directory and git init it' },
                        { verb: 'migrate',       description: 'copy the data dir with its history to an external path, then rename the original aside' }],
  'read-file':         [{ verb: '',              description: 'read one file from the katana spill directory' }],
  review:              [{ verb: 'list',          description: 'list solved problems with when, how it went and topic: --sort age|grade|topic [--pattern <p>]' },
                        { verb: 'suggest',       description: 'suggest one solved problem to re-solve, with the reason' },
                        { verb: 'start',         description: 'open a review run for one solved problem: --slug <slug>' },
                        { verb: 'prepare',       description: 'put the old solution aside and scaffold a fresh file: --slug <slug>' },
                        { verb: 'blind-pair',    description: 'write old and new solutions as A/B for the blind comparer; --cleanup removes them' },
                        { verb: 'restore',       description: 'swap the old solution back, archiving the new one: --slug <slug> [--abandon]' }],
  followup:            [{ verb: 'start',         description: 'open a recruiter follow-up run on a solved problem: --slug <slug>' },
                        { verb: 'select',        description: 'choose the variation: --slug --id --method "<signature>" --constraint "<line>"' },
                        { verb: 'prepare',       description: 'create the follow-up class and test, compile, write the variant record: --slug [--edge-cases <json>]' },
                        { verb: 'decline',       description: 'record that the offered follow-up was declined: --slug <slug>' },
                        { verb: 'note',          description: 'upsert the follow-up row in knowledge/followups/<slug>.md: --slug --json' }],
  env:                 [{ verb: 'doctor',        description: 'report every environment finding in one pass' },
                        { verb: 'fix',           description: 'apply or return the fix for one finding: --id <finding-id>' }],
};

// Renders the noun+verb surface as plain text. Used by --help/-h/help (stdout,
// exit 0) and the bare-invocation path (stderr, exit 1) — see main(). The noun
// repeats on every verb line (rather than being omitted after the first, as a
// column layout would do) so a reader — and the drift test's substring
// assertions like "session checkpoint" — can always find a noun+verb pair on
// one line without cross-referencing the row above it.
function renderHelp() {
  const lines = ['Usage: node bin/katana-tools.cjs <noun> <verb> [args] [--raw] [--pick <dot.path>]', ''];
  for (const noun of Object.keys(HELP)) {
    for (const entry of HELP[noun]) {
      const label = entry.verb ? `${noun} ${entry.verb}` : noun;
      lines.push(`  ${label} — ${entry.description}`);
    }
  }
  return lines.join('\n');
}

// ─── Arg parsing helpers ──────────────────────────────────────────────────────

/**
 * Extract named --flag <value> pairs from an args array.
 * Returns an object mapping flag names to their values (null if absent).
 */
function parseNamedArgs(args, valueFlags = [], booleanFlags = []) {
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

/**
 * Collect all tokens after --flag until the next --flag or end of args.
 * Handles multi-word values like --ref "blind75 #1" and --next "...".
 * Returns null if the flag is absent.
 */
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

// ─── CLI entry point ───────────────────────────────────────────────────────────

function main() {
  const args = process.argv.slice(2);

  // Strip --raw
  let raw = false;
  const rawIdx = args.indexOf('--raw');
  if (rawIdx !== -1) {
    raw = true;
    args.splice(rawIdx, 1);
  }

  // Strip --pick <dot.path>
  let pick = null;
  const pickIdx = args.indexOf('--pick');
  if (pickIdx !== -1) {
    pick = args[pickIdx + 1];
    args.splice(pickIdx, 2);
  }

  // Strip --cwd / --cwd=
  const cwdEqArg = args.find(arg => arg.startsWith('--cwd='));
  const cwdIdx = args.indexOf('--cwd');
  if (cwdEqArg) {
    args.splice(args.indexOf(cwdEqArg), 1);
  } else if (cwdIdx !== -1) {
    args.splice(cwdIdx, 2);
  }

  if (args.includes('--help') || args.includes('-h') || args[0] === 'help') {
    process.stdout.write(renderHelp() + '\n');
    process.exit(0);
  }

  const command = args[0];
  if (!command) {
    error(renderHelp());
  }

  if (pick) {
    // output() — the one funnel every leaf already goes through — applies
    // the projection; see bin/lib/core.cjs setPick()/pickPath().
    setPick(pick);
  }

  runCommand(command, args, raw);
}

function runCommand(command, args, raw) {
  switch (command) {
    case 'paths': {
      const verb = args[1];
      if (verb === 'show' || !verb) {
        const paths = require('./lib/paths.cjs');
        paths.cmdPathsShow(raw);
      } else {
        error('Usage: katana-tools paths show');
      }
      break;
    }

    case 'init': {
      const verb = args[1];
      if (verb === 'session') {
        try {
          const session = require('./lib/session.cjs');
          session.cmdInitSession(args, raw);
        } catch (err) {
          if (err.code === 'MODULE_NOT_FOUND') {
            error('Subcommand not yet implemented: ' + command + ' (missing ./lib/session.cjs)');
          }
          throw err;
        }
      } else {
        error('Usage: katana-tools init session --ref "<free-form>"');
      }
      break;
    }

    case 'session': {
      const verb = args[1];
      try {
        const session = require('./lib/session.cjs');
        if (verb === 'resume') session.cmdSessionResume(raw);
        else if (verb === 'checkpoint') session.cmdSessionCheckpoint(args, raw);
        else if (verb === 'complete-step') session.cmdSessionCompleteStep(args, raw);
        else if (verb === 'archive') session.cmdSessionArchive(raw);
        else error('Usage: katana-tools session <resume|checkpoint|complete-step|archive>');
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: ' + command + ' (missing ./lib/session.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'state': {
      const verb = args[1];
      try {
        const state = require('./lib/state.cjs');
        if (verb === 'append') state.cmdStateAppend(args, raw);
        else if (verb === 'read') state.cmdStateRead(args, raw);
        else if (verb === 'recompute') state.cmdStateRecompute(raw);
        else error('Usage: katana-tools state <append|read|recompute>');
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: ' + command + ' (missing ./lib/state.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'hint': {
      const verb = args[1];
      try {
        const hints = require('./lib/hints.cjs');
        if (verb === 'show') hints.cmdHintShow(args, raw);
        else if (verb === 'can-raise') hints.cmdHintCanRaise(args, raw);
        else if (verb === 'raise') hints.cmdHintRaise(args, raw);
        else if (verb === 'reset') hints.cmdHintReset(args, raw);
        else error('Usage: katana-tools hint <show|can-raise|raise|reset>');
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: ' + command + ' (missing ./lib/hints.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'catalog': {
      const verb = args[1];
      try {
        const catalog = require('./lib/catalog.cjs');
        if (verb === 'query') catalog.cmdCatalogQuery(args, raw);
        else if (verb === 'upsert') catalog.cmdCatalogUpsert(args, raw);
        else if (verb === 'patterns') catalog.cmdCatalogPatterns(raw);
        else error('Usage: katana-tools catalog <query|upsert|patterns>');
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: ' + command + ' (missing ./lib/catalog.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'scaffold': {
      const verb = args[1];
      try {
        const scaffold = require('./lib/scaffold.cjs');
        if (verb === 'problem') scaffold.cmdScaffoldProblem(args, raw);
        else error('Usage: katana-tools scaffold problem --slug <slug>');
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: ' + command + ' (missing ./lib/scaffold.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'test': {
      try {
        const maven = require('./lib/maven.cjs');
        maven.cmdTest(args, raw);
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: ' + command + ' (missing ./lib/maven.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'validate-md': {
      // validate-md is a verbless noun — copy the shape of case 'test'.
      try {
        const markdown = require('./lib/markdown.cjs');
        markdown.cmdValidateMd(args, raw);
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: validate-md (missing ./lib/markdown.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'repair-frontmatter': {
      try {
        const frontmatter = require('./lib/frontmatter.cjs');
        frontmatter.cmdRepairFrontmatter(args, raw);
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: repair-frontmatter (missing ./lib/frontmatter.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'textbook': {
      const verb = args[1];
      try {
        const textbook = require('./lib/textbook.cjs');
        if (verb === 'merge') textbook.cmdTextbookMerge(args, raw);
        else if (verb === 'init-stubs') textbook.cmdTextbookInitStubs(args, raw);
        else error('Usage: katana-tools textbook <merge|init-stubs>');
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: ' + command + ' (missing ./lib/textbook.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'knowledge': {
      const verb = args[1];
      try {
        const knowledge = require('./lib/knowledge.cjs');
        if (verb === 'index') knowledge.cmdKnowledgeIndex(args, raw);
        else error('Usage: katana-tools knowledge index');
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: ' + command + ' (missing ./lib/knowledge.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'cost': {
      const verb = args[1];
      try {
        const cost = require('./lib/cost.cjs');
        if (verb === 'join') cost.cmdCostJoin(args, raw);
        else error('Usage: katana-tools cost join');
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: ' + command + ' (missing ./lib/cost.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'calibration': {
      const verb = args[1];
      try {
        const calibration = require('./lib/calibration.cjs');
        if (verb === 'aggregate') calibration.cmdCalibrationAggregate(args, raw);
        else error('Usage: katana-tools calibration aggregate [--write]');
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: ' + command + ' (missing ./lib/calibration.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'review': {
      const verb = args[1];
      const review = require('./lib/review.cjs');
      if (verb === 'list') review.cmdReviewList(args, raw);
      else if (verb === 'suggest') review.cmdReviewSuggest(raw);
      else if (verb === 'start') review.cmdReviewStart(args, raw);
      else if (verb === 'prepare') review.cmdReviewPrepare(args, raw);
      else if (verb === 'blind-pair') review.cmdReviewBlindPair(args, raw);
      else if (verb === 'restore') review.cmdReviewRestore(args, raw);
      else error('Usage: katana-tools review <list|suggest|start|prepare|blind-pair|restore>');
      break;
    }

    case 'followup': {
      const verb = args[1];
      const followup = require('./lib/followup.cjs');
      if (verb === 'start') followup.cmdFollowupStart(args, raw);
      else if (verb === 'select') followup.cmdFollowupSelect(args, raw);
      else if (verb === 'prepare') followup.cmdFollowupPrepare(args, raw);
      else if (verb === 'decline') followup.cmdFollowupDecline(args, raw);
      else if (verb === 'note') followup.cmdFollowupNote(args, raw);
      else error('Usage: katana-tools followup <start|select|prepare|decline|note>');
      break;
    }

    case 'record': {
      const verb = args[1];
      try {
        const record = require('./lib/record.cjs');
        if (verb === 'commit') record.cmdRecordCommit(args, raw);
        else if (verb === 'init') record.cmdRecordInit(args, raw);
        else if (verb === 'migrate') record.cmdRecordMigrate(args, raw);
        else error('Usage: katana-tools record <commit|init|migrate>');
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: ' + command + ' (missing ./lib/record.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'read-file': {
      // read-file is a verbless noun — copy the shape of case 'validate-md'.
      try {
        const readfile = require('./lib/readfile.cjs');
        readfile.cmdReadFile(args, raw);
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: read-file (missing ./lib/readfile.cjs)');
        }
        throw err;
      }
      break;
    }

    case 'env': {
      const verb = args[1];
      try {
        const env = require('./lib/env.cjs');
        if (verb === 'doctor') env.cmdEnvDoctor(raw);
        else if (verb === 'fix') env.cmdEnvFix(args, raw);
        else error('Usage: katana-tools env <doctor|fix>');
      } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND') {
          error('Subcommand not yet implemented: ' + command + ' (missing ./lib/env.cjs)');
        }
        throw err;
      }
      break;
    }

    default:
      error('Unknown command: ' + command);
  }
}

// Only run the CLI when this file is the process entry point. Guarded so
// test/cli-surface.test.cjs can `require` this module for HELP/renderHelp
// without main() parsing the test runner's own argv and calling
// process.exit() out from under it.
if (require.main === module) {
  main();
}

module.exports = { HELP };
