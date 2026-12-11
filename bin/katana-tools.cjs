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
 *   paths    show
 *   init     session --ref "<free-form>"
 *   session  resume
 *            checkpoint --state <S0..S13> --problem <slug> [--mode <m>] [--completed <csv>]
 *                       [--next <text>] [--patterns <csv>] [--last-test <json>] [--files <json>]
 *            complete-step --problem <slug> --step <step>
 *            archive
 *   state    append --type <event> [--problem <slug>] [--patterns <csv>] [--json '<obj>']
 *            read --problem <slug> | --patterns | --due
 *            recompute
 *   hint     show --problem <slug>
 *            can-raise --problem <slug>
 *            raise --problem <slug> [--to <n>] [--jump]
 *            reset --problem <slug>
 *   catalog  query --ref "<free-form>"
 *            upsert --slug <slug> --json '<record>'
 *            patterns
 *   scaffold problem --slug <slug>
 *   test     <slug>
 *   validate-md <path>
 *               --promote <scratch path> --to <dest path>
 *   repair-frontmatter [--problem <slug>]
 *   textbook merge --pattern <slug> --problem <slug> --title <text> --block <path> [--takeaway <text>]
 *             init-stubs [--pattern <slug>]
 *   knowledge index
 *   record   commit --message "<text>" [--interview]
 *            init
 *   read-file <path>
 *   env      doctor
 *            fix --id <finding-id>
 *
 * `session checkpoint`'s flags are authoritative and complete: --patterns,
 * --last-test and --files are part of the contract, not plan-02 extras.
 * --files takes a JSON object {"solution":"<abs path>","test":"<abs path>"} and
 * is the only writer of current.json.files; without it the hint gate's
 * solution_mtime evidence kind can never fire and the resume brief's files
 * field is always empty. `scaffold problem` returns those two paths but never
 * writes state — the orchestrator passes them through to `session checkpoint`.
 */

const path = require('path');
const { error, output, setPick } = require('./lib/core.cjs');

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

  const command = args[0];
  if (!command) {
    error(
      'Usage: node bin/katana-tools.cjs <noun> <verb> [args] [--raw] [--pick <dot.path>]\n' +
      'Nouns: paths, init, session, state, hint, catalog, scaffold, test, validate-md, repair-frontmatter, textbook, knowledge, record, read-file, env'
    );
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

    case 'record': {
      const verb = args[1];
      try {
        const record = require('./lib/record.cjs');
        if (verb === 'commit') record.cmdRecordCommit(args, raw);
        else if (verb === 'init') record.cmdRecordInit(args, raw);
        else error('Usage: katana-tools record <commit|init>');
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

main();
