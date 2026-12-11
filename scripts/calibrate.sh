#!/bin/bash
#
# calibrate.sh — the real, independent, blind katana-code-reviewer spawn
# driver for the rubric-calibration fixture set.
#
# This script is never run in CI and no test may invoke it — it spends real
# money on real `claude -p` subprocess spawns. There is deliberately no
# allow-rule in .claude/settings.json for `claude` or for `scripts/`: running
# this inside a Claude Code session will prompt for permission, and that is
# correct, not a bug to fix.
#
# CLAUDE.md mechanism actually used: NONE — tested, not assumed. A real spawn
# through the plain `claude -p --agent katana-code-reviewer ...` command was
# grepped for the literal string "Katana House Rules" in its own transcript
# (found: 1 occurrence, plus "GSD Workflow Enforcement": 1 occurrence) — this
# project's CLAUDE.md IS injected into every headless spawn made this way.
# Both documented suppression options were tried and BOTH fail before any
# model call, by rejecting the custom agent outright:
#   --bare       -> "--agent 'katana-code-reviewer' not found. Available
#                    agents: claude, Explore, general-purpose, Plan,
#                    statusline-setup" (--bare's own --help text says agents
#                    must then come from --agents JSON, i.e. re-authoring the
#                    committed agent file inline — not acceptable, see plan's
#                    own note on this)
#   --safe-mode  -> "--agent 'katana-code-reviewer' not found. Available
#                    agents: claude, Explore, general-purpose, Plan" (its own
#                    --help text says this disables all customizations
#                    including custom agents, confirmed empirically)
# No other claude --help flag suppresses CLAUDE.md auto-discovery while still
# resolving a project-defined custom agent. Per the plan's own fallback: this
# is accepted and disclosed rather than hidden — the real S8_REVIEW review
# step also runs in a session where CLAUDE.md is loaded, so including it here
# is arguably the more faithful simulation of the real reviewer's conditions,
# not a confound unique to calibration.
#
# $TMPDIR note: a per-run temp directory under the default $TMPDIR was NOT
# readable by a headless spawn in this environment — the first real spawn
# made while building this script returned permission_denials for all three
# `Read` calls against a $TMPDIR-rooted path, with a `NOT-VERIFIED` verdict as
# a direct consequence (the agent's own <review_procedure> correctly refused
# to guess). Fixed empirically with --add-dir pointing at the exact per-run
# temp directory; a second spawn against the identical inputs then succeeded
# with permission_denials: [] and a verdict matching expected.json exactly.
# This script therefore always passes --add-dir "$RUN_DIR" to every matrix
# spawn, not only to the one-off blindness-test spawn.
#
# No model call exists in this script's sibling bin/lib/calibration.cjs —
# that module is the deterministic aggregation half, and it must never shell
# out to `claude`. This script is the one place in the repo that does, kept
# outside bin/ on purpose (see plan 07's own context block).
#
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

FIXTURES_DIR="$REPO_ROOT/katana/fixtures/rubric-calibration"
RUNS_DIR="$FIXTURES_DIR/runs"
RUBRIC_PATH="katana/references/review-rubric.md"
COST_REF_PATH="katana/references/java-operation-costs.md"

# Exactly five runs per case, fixed in advance. This count is NOT adaptive —
# a borderline case is never re-run to break a tie, because "this one looks
# borderline, let me run it again" biases the agreement rate upward. That
# instinct is the reason this comment exists: do not add retry/re-run logic
# here, ever, for any reason, including a run that merely looks odd.
RUNS_PER_CASE=5

# ─── Helpers ────────────────────────────────────────────────────────────────

# Preflight, once. Abort the whole batch on failure, before any real matrix
# spawn. A non-zero exit or the "--agent ... not found" message both abort —
# discovering at run 37 that 36 runs used the wrong agent is exactly what
# this guards against.
preflight() {
  echo "--- preflight: does --agent katana-code-reviewer resolve? ---"
  if ! echo hi | claude -p --agent katana-code-reviewer --output-format json \
         --model sonnet --permission-prompts none > /tmp/katana-calibrate-preflight.json 2>&1; then
    echo "PREFLIGHT FAILED. Aborting before any real matrix run." >&2
    cat /tmp/katana-calibrate-preflight.json >&2
    exit 1
  fi
  if grep -q "not found. Available agents:" /tmp/katana-calibrate-preflight.json 2>/dev/null; then
    echo "PREFLIGHT FAILED: agent name did not resolve. Aborting before any real matrix run." >&2
    cat /tmp/katana-calibrate-preflight.json >&2
    exit 1
  fi
  echo "preflight ok"
  rm -f /tmp/katana-calibrate-preflight.json
}

# Discover case directories by listing the fixtures directory — never
# hardcoded and never taken from an argument, so a case name can never
# become attacker-controlled text on this script's command line (T-08-29).
discover_cases() {
  find "$FIXTURES_DIR" -maxdepth 1 -mindepth 1 -type d -name 'runs' -prune -o \
       -maxdepth 1 -mindepth 1 -type d -print | xargs -n1 basename | sort
}

# Build one neutral, opaque per-run input directory. Echoes its path.
build_run_dir() {
  local case_dir="$1"
  local run_dir
  run_dir="$(mktemp -d "${TMPDIR:-/tmp}/katana-review-XXXXXX")"
  cp "$case_dir/Solution.java" "$run_dir/Solution.java"
  cp "$case_dir/test-result.json" "$run_dir/test-result.json"
  cp "$case_dir/catalog.json" "$run_dir/catalog.json"
  # Slug normalisation via node -e, not sed, so the result stays valid JSON.
  # Rewrites only `slug`; `title` is identical across every case already and
  # is left untouched.
  node -e '
    const fs = require("fs");
    const p = process.argv[1];
    const d = JSON.parse(fs.readFileSync(p, "utf-8"));
    d.slug = "pair-sums-to-target";
    fs.writeFileSync(p, JSON.stringify(d, null, 2));
  ' "$run_dir/catalog.json"
  echo "$run_dir"
}

# Build the stdin prompt for one run into the given path.
build_prompt() {
  local run_dir="$1"
  local out_path="$2"
  cat > "$out_path" <<PROMPT
Review the Java solution at the following paths.

Solution file: $run_dir/Solution.java
Test result: $run_dir/test-result.json
Catalog record: $run_dir/catalog.json
Review rubric: $RUBRIC_PATH
Java operation costs reference: $COST_REF_PATH

You are receiving paths only. Do not request conversation context.
PROMPT
}

# Extract the fields that matter from a result object and write the saved
# per-run file, including for a failed run. Normalises any $TMPDIR-rooted
# prefix in the saved `result` text out to a stable placeholder before the
# file is written — the per-run temp directory is author-machine-specific
# and these files get committed (T-08-30).
save_run_file() {
  local raw_json_path="$1"
  local run_dir="$2"
  local case_name="$3"
  local run_num="$4"
  local claude_version="$5"
  local dest="$RUNS_DIR/$case_name/run-$run_num.json"
  mkdir -p "$RUNS_DIR/$case_name"
  node -e '
    const fs = require("fs");
    const [rawPath, runDir, destPath, claudeVersion] = process.argv.slice(1);
    let obj = {};
    try {
      obj = JSON.parse(fs.readFileSync(rawPath, "utf-8"));
    } catch (e) {
      obj = { is_error: true, subtype: "parse-error", result: "" };
    }
    let result = typeof obj.result === "string" ? obj.result : "";
    // Replace every occurrence of the per-run temp dir with a stable
    // placeholder so no author-machine path is committed.
    result = result.split(runDir).join("<RUN_DIR>");
    const out = {
      result,
      is_error: obj.is_error ?? true,
      subtype: obj.subtype ?? null,
      terminal_reason: obj.terminal_reason ?? null,
      session_id: obj.session_id ?? null,
      total_cost_usd: obj.total_cost_usd ?? null,
      num_turns: obj.num_turns ?? null,
      duration_ms: obj.duration_ms ?? null,
      permission_denials: obj.permission_denials ?? [],
      canonical_model: (() => {
        const mu = obj.modelUsage || {};
        const keys = Object.keys(mu);
        return keys.length > 0 ? (mu[keys[0]].canonicalModel ?? null) : null;
      })(),
      claude_version: claudeVersion,
      captured_at: new Date().toISOString(),
    };
    fs.writeFileSync(destPath, JSON.stringify(out, null, 2) + "\n");
  ' "$raw_json_path" "$run_dir" "$dest" "$claude_version"
  echo "$dest"
}

# ─── 3. Blindness: does CLAUDE.md reach a headless spawn? Tested above,  ───
# not assumed — see the header comment for the full empirical record. No
# suppression flag both hides CLAUDE.md and still resolves a custom agent,
# so none is passed here; this is disclosed, not silently accepted.

# ─── 4/5/6. The matrix ─────────────────────────────────────────────────────

run_one_spawn() {
  local case_name="$1"
  local run_num="$2"
  local claude_version="$3"
  local case_dir="$FIXTURES_DIR/$case_name"

  local run_dir
  run_dir="$(build_run_dir "$case_dir")"

  local prompt_path="$run_dir/.prompt.txt"
  build_prompt "$run_dir" "$prompt_path"

  local raw_out="$run_dir/.raw-result.json"
  # Prompt arrives on redirected stdin, never as a positional argument —
  # --agent/--output-format/--model/--permission-prompts/--add-dir are all
  # variadic-adjacent flags and a positional prompt after any of them would
  # be silently swallowed as another flag value.
  set +e
  claude -p \
    --agent katana-code-reviewer \
    --output-format json \
    --model sonnet \
    --permission-prompts none \
    --add-dir "$run_dir" \
    < "$prompt_path" > "$raw_out" 2>"$run_dir/.stderr.txt"
  local exit_code=$?
  set -e

  if [ "$exit_code" -ne 0 ]; then
    echo "{\"is_error\": true, \"subtype\": \"process-exit-$exit_code\"}" > "$raw_out"
  fi

  local saved
  saved="$(save_run_file "$raw_out" "$run_dir" "$case_name" "$run_num" "$claude_version")"

  local is_error
  is_error="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf-8")).is_error)' "$saved")"
  local cost
  cost="$(node -e 'const v=JSON.parse(require("fs").readFileSync(process.argv[1],"utf-8")).total_cost_usd; console.log(v==null?0:v)' "$saved")"

  echo "  $case_name run $run_num -> saved $saved (is_error=$is_error, cost=\$$cost)" >&2

  rm -rf "$run_dir"

  echo "$is_error $cost"
}

main() {
  local claude_version
  claude_version="$(claude --version 2>&1 || true)"

  echo "=== katana calibration driver ==="
  echo "repo root:      $REPO_ROOT"
  echo "claude version: $claude_version"
  echo ""
  echo "WARNING: this run will fire the machine's Stop hook once per spawn —"
  echo "up to $((RUNS_PER_CASE * 8)) times for a full matrix. Notifications are"
  echo "expected, not a sign anything broke."
  echo ""

  preflight

  mkdir -p "$RUNS_DIR"

  local total_runs=0
  local total_errors=0
  local total_cost=0

  for case_name in $(discover_cases); do
    echo "--- case: $case_name ---"
    for run_num in $(seq 1 "$RUNS_PER_CASE"); do
      local line
      line="$(run_one_spawn "$case_name" "$run_num" "$claude_version")"
      local is_err
      local cost
      is_err="$(echo "$line" | awk '{print $1}')"
      cost="$(echo "$line" | awk '{print $2}')"
      total_runs=$((total_runs + 1))
      if [ "$is_err" = "true" ]; then
        total_errors=$((total_errors + 1))
      fi
      total_cost="$(node -e "console.log(($total_cost + $cost))" )"
      # Never retry a failed spawn and never skip saving its file — a
      # dropped failure biases agreement upward. There is no retry call
      # anywhere below this line, by design.
    done
  done

  echo ""
  echo "=== calibration matrix complete ==="
  echo "total runs:   $total_runs"
  echo "total errors: $total_errors"
  echo "total cost:   \$$total_cost"
}

if [ "${1:-}" = "--run-matrix" ]; then
  main
else
  cat <<USAGE
Usage: scripts/calibrate.sh --run-matrix

This runs the full $((RUNS_PER_CASE))-run-per-case matrix across every case
directory under katana/fixtures/rubric-calibration/ (eight cases today,
forty spawns total), at roughly \$0.15 per spawn (~\$6 total). It is gated
behind an explicit --run-matrix flag so sourcing or accidentally executing
this script never spends money by surprise. --run-matrix runs the preflight
first and aborts the whole batch before any real matrix spawn if it fails.
USAGE
fi
