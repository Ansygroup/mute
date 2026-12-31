#!/usr/bin/env bash
# Run the checks CI runs, in a sandbox, on the patch you are about to push.
#
# The value is that the answer arrives before the push instead of from a queue that is
# thirty-seven runs deep. It runs the repository's own scripts rather than a copy of
# them, so a check that passes here is the check CI runs, not a lookalike.
#
# A sandbox kills a command at about two minutes, which is shorter than the suite takes.
# That is why --suite exists: it records each test file as it finishes and the next call
# picks up where this one stopped, so 495 files is fifteen or twenty calls and not an
# impossibility.
#
# Usage:
#   scripts/sandbox-check.sh                              # types, lint, format, apps
#   scripts/sandbox-check.sh tests/approvals.test.ts ...  # and those test files
#   scripts/sandbox-check.sh --db tests/approvals.test.ts # with a disposable PostgreSQL
#   scripts/sandbox-check.sh --suite --shard 1/3 --db     # resume the suite, a call at a time
#
# Options:
#   --db              Start a disposable PostgreSQL and export TEST_DATABASE_URL.
#   --suite           Run the suite across calls, resuming where the last call stopped.
#   --shard N/M       With --suite: the shard to run. The same split CI uses.
#   --from-file PATH  With --suite: the files to run, one path per line.
#   --state PATH      Where --suite records what it finished. Default under the cache,
#                     one file per shard.
#   --budget SECS     How long --suite may spend running tests this call. Default 100,
#                     which leaves room inside a two-minute command.
#   --no-typecheck    Skip the type check.
#   --no-lint         Skip lint, the import boundaries, the capability catalog and the skills.
#   --no-apps         Skip the app connector check.
#   --no-format       Skip the format check.
#   --no-tests        Only the checks that do not need a test file.
#   --timeout SECS    Per test file timeout. Default 120, as CI uses.
#
# A database started here lives for this command only. The sandbox stops background
# processes when a command returns, so there is no server to leave running between calls.
set -uo pipefail

# Without this, a failed cd runs every check in whatever directory the caller
# happened to be in and reports on the wrong tree.
cd "$(dirname "$0")/.." || {
  echo "sandbox-check: cannot find the repository root from $0" >&2
  exit 2
}

WITH_DB=0
SUITE=0
SHARD=""
FROM_FILE=""
STATE=""
BUDGET=100
DO_TYPECHECK=1
DO_LINT=1
DO_APPS=1
DO_FORMAT=1
DO_TESTS=1
TEST_TIMEOUT=120
FILES=()

while [ $# -gt 0 ]; do
  case "$1" in
    --db) WITH_DB=1; shift ;;
    --suite) SUITE=1; shift ;;
    --shard) SHARD="$2"; shift 2 ;;
    --from-file) FROM_FILE="$2"; shift 2 ;;
    --state) STATE="$2"; shift 2 ;;
    --budget) BUDGET="$2"; shift 2 ;;
    --no-typecheck) DO_TYPECHECK=0; shift ;;
    --no-lint) DO_LINT=0; shift ;;
    --no-apps) DO_APPS=0; shift ;;
    --no-format) DO_FORMAT=0; shift ;;
    --no-tests) DO_TESTS=0; shift ;;
    --timeout) TEST_TIMEOUT="$2"; shift 2 ;;
    -h|--help) sed -n '2,40p' "$0"; exit 0 ;;
    -*) echo "sandbox-check: unknown option $1" >&2; exit 2 ;;
    *) FILES+=("$1"); shift ;;
  esac
done

# Options that only mean something with --suite used to be accepted and
# silently ignored without it, and named files were silently ignored with it.
# An option that does nothing is a check the caller thinks ran and did not.
if [ "$SUITE" != 1 ] && { [ -n "$SHARD" ] || [ -n "$FROM_FILE" ]; }; then
  echo "sandbox-check: --shard and --from-file only mean something with --suite" >&2
  exit 2
fi
if [ "$SUITE" = 1 ] && [ ${#FILES[@]} -gt 0 ]; then
  echo "sandbox-check: named test files are not run with --suite; drop one or the other" >&2
  exit 2
fi

CACHE="${MUTE_SANDBOX_CACHE:-$HOME/.cache/mute-sandbox}"
PG_PID=""
PG_DATA=""
PG_LOG=""

say() { printf '\n== %s\n' "$*"; }

cleanup() {
  if [ -n "$PG_PID" ] && kill -0 "$PG_PID" 2>/dev/null; then
    kill "$PG_PID" 2>/dev/null || true
    wait "$PG_PID" 2>/dev/null || true
  fi
  [ -n "$PG_DATA" ] && rm -rf "$PG_DATA" "$PG_LOG"
}
trap cleanup EXIT

if [ -x "$CACHE/node/bin/node" ]; then
  export PATH="$CACHE/node/bin:$PATH"
fi
export COREPACK_HOME="$CACHE/corepack"
export PNPM_HOME="$CACHE/pnpm-home"
export PATH="$PNPM_HOME:$PATH"

if [ ! -x node_modules/.bin/tsx ]; then
  echo "sandbox-check: this tree has no usable node_modules. Run scripts/sandbox-setup.sh first." >&2
  exit 2
fi

start_db() {
  local bin="$CACHE/pg/postgres/bin" port="${SANDBOX_DB_PORT:-55432}"
  if [ ! -x "$bin/postgres" ]; then
    echo "sandbox-check: no postgres in $CACHE/pg/postgres. Re-run scripts/sandbox-setup.sh without --no-db." >&2
    exit 2
  fi
  PG_DATA=$(mktemp -d "${TMPDIR:-/tmp}/mute-pg-XXXXXX")
  PG_LOG="$PG_DATA.log"
  # fsync off and a private data directory: this database is thrown away at the end of
  # the command, so durability buys nothing and costs the run its time budget. The log
  # lives beside the directory, never inside it: initdb refuses a directory that already
  # holds a file, and opening the log first is exactly that.
  "$bin/initdb" -D "$PG_DATA" -U nod --auth=trust -E UTF8 >"$PG_LOG" 2>&1 || {
    echo "sandbox-check: initdb failed" >&2; tail -5 "$PG_LOG" >&2; exit 1; }
  "$bin/postgres" -D "$PG_DATA" -p "$port" -k /tmp -c listen_addresses=127.0.0.1 \
    -c fsync=off -c full_page_writes=off -c synchronous_commit=off >>"$PG_LOG" 2>&1 &
  PG_PID=$!
  # The embedded build ships initdb, pg_ctl and postgres and nothing else: no psql, no
  # pg_isready, no createdb. Readiness and the database are done through the pg client the
  # repository already depends on, so the check needs no tool the tree does not have.
  cat > ".sandbox-db-$$.mjs" <<EOF
import pg from 'pg';
const port = $port;
let last;
for (let i = 0; i < 100; i++) {
  const client = new pg.Client({ connectionString: \`postgresql://nod@127.0.0.1:\${port}/postgres\` });
  try {
    await client.connect();
    await client.query('create database nod_test').catch((e) => {
      if (e.code !== '42P04') throw e;
    });
    await client.end();
    process.exit(0);
  } catch (error) {
    last = error;
    await client.end().catch(() => {});
    await new Promise((r) => setTimeout(r, 200));
  }
}
console.error(last?.message ?? 'no connection');
process.exit(1);
EOF
  if ! node ".sandbox-db-$$.mjs"; then
    rm -f ".sandbox-db-$$.mjs"
    echo "sandbox-check: postgres did not start" >&2; tail -10 "$PG_LOG" >&2; exit 1
  fi
  rm -f ".sandbox-db-$$.mjs"
  export TEST_DATABASE_URL="postgresql://nod@127.0.0.1:${port}/nod_test"
  echo "postgres 17 on port $port, database nod_test"
}

RESULTS=()
run_step() {
  local name="$1"; shift
  local start=$(date +%s)
  if "$@"; then
    RESULTS+=("PASS  $name  $(( $(date +%s) - start ))s")
  else
    RESULTS+=("FAIL  $name  $(( $(date +%s) - start ))s")
  fi
}

# The suite, a call at a time. One file at a time, as CI runs it, because each file boots
# its own server; every finished file is appended to the state file the moment it ends, so
# a command killed mid-run loses only the file it was on.
suite_files() {
  if [ -n "$FROM_FILE" ]; then
    grep -v '^[[:space:]]*$' "$FROM_FILE"
  elif [ -n "$SHARD" ]; then
    ./node_modules/.bin/tsx scripts/test-shard.ts --shard "${SHARD%%/*}" --shards "${SHARD##*/}"
  else
    ls tests/*.test.ts
  fi
}

recorded() { awk -F'\t' -v f="$1" '$2 == f { found = 1 } END { exit !found }' "$STATE"; }

run_suite() {
  [ -n "$STATE" ] || STATE="$CACHE/suite-state${SHARD:+-${SHARD%%/*}-of-${SHARD##*/}}.tsv"
  mkdir -p "$(dirname "$STATE")" "$CACHE/suite-fails"
  touch "$STATE"
  local list total start ran=0
  # A listing that fails, or lists nothing, used to fall through with total 0:
  # the loop ran zero files, 0 recorded was not less than 0 planned, and the
  # suite reported "complete and green" over no tests at all.
  if ! list=$(suite_files | tr ' ' '\n' | grep -v '^[[:space:]]*$'); then
    echo "suite: could not list the test files; nothing ran, so this is not a pass" >&2
    return 1
  fi
  total=$(printf '%s\n' "$list" | grep -c .)
  if [ "$total" -eq 0 ]; then
    echo "suite: no test files listed; nothing ran, so this is not a pass" >&2
    return 1
  fi
  start=$(date +%s)
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    recorded "$file" && continue
    if [ $(( $(date +%s) - start )) -ge "$BUDGET" ]; then
      echo "budget of ${BUDGET}s reached, stopping before $file"
      break
    fi
    local t0 log
    t0=$(date +%s)
    log="$CACHE/suite-fails/$(echo "$file" | tr '/' '_').log"
    if ./node_modules/.bin/tsx --test --test-concurrency=1 \
        --test-timeout=$((TEST_TIMEOUT * 1000)) "$file" >"$log" 2>&1; then
      printf 'PASS\t%s\t%s\n' "$file" "$(( $(date +%s) - t0 ))" >>"$STATE"
      rm -f "$log"
    else
      printf 'FAIL\t%s\t%s\n' "$file" "$(( $(date +%s) - t0 ))" >>"$STATE"
      echo "   failing output: $log"
    fi
    ran=$((ran + 1))
    echo "  [$(grep -c . "$STATE")/$total] $(awk -F'\t' 'END{print $1}' "$STATE") $file  $(( $(date +%s) - t0 ))s"
  done <<<"$list"

  # Counted against this call's file list, not against every line the state
  # file has ever held: stale entries from another shard or a longer list
  # used to inflate the recorded count past the total while files in this
  # list had never run, and a stale FAIL for a deleted file stayed red
  # forever. The last record for a file wins.
  local done_n=0 failed=0 failing="" f result
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    result=$(awk -F'\t' -v f="$f" '$2 == f { r = $1 } END { print r }' "$STATE")
    [ -n "$result" ] || continue
    done_n=$((done_n + 1))
    if [ "$result" = FAIL ]; then
      failed=$((failed + 1))
      failing="$failing  $f
"
    fi
  done <<<"$list"
  echo
  echo "suite${SHARD:+ shard $SHARD}: $done_n of $total files recorded, $failed failing, $ran run this call"
  if [ "$failed" -gt 0 ]; then
    echo "failing files:"
    printf '%s' "$failing"
    echo "state: $STATE"
    return 1
  fi
  if [ "$done_n" -lt "$total" ]; then
    echo "not finished. Run the same command again: it resumes from $STATE."
    return 3
  fi
  echo "complete and green. State: $STATE"
  return 0
}

if [ "$WITH_DB" = 1 ]; then
  say "database"
  start_db
fi

if [ "$DO_TYPECHECK" = 1 ]; then
  say "typecheck (bun check --no-script)"
  run_step typecheck pnpm run --silent typecheck
fi

if [ "$DO_LINT" = 1 ]; then
  say "lint (oxlint, import boundaries, capability catalog, skills)"
  run_step lint pnpm run --silent lint
fi

if [ "$DO_FORMAT" = 1 ]; then
  say "format:check"
  # It diffs against a base commit. A copy that was never a clone has no origin/main, and
  # failing there would report a missing base as a formatting problem.
  if git rev-parse --git-dir >/dev/null 2>&1 && git rev-parse --verify origin/main >/dev/null 2>&1; then
    run_step format pnpm run --silent format:check
  else
    echo "   skipped: no origin/main to diff against. Run pnpm format, or set FORMAT_BASE=<sha>."
    RESULTS+=("SKIP  format (no origin/main to diff against)")
  fi
fi

if [ "$DO_APPS" = 1 ]; then
  say "app connectors (check:apps)"
  run_step check:apps pnpm run --silent check:apps
fi

if [ "$DO_TESTS" = 1 ]; then
  if [ "$SUITE" = 1 ]; then
    say "suite${SHARD:+, shard $SHARD}"
    run_suite
    case $? in
      0) RESULTS+=("PASS  suite") ;;
      3) RESULTS+=("PARTIAL  suite, resumes next call") ;;
      *) RESULTS+=("FAIL  suite") ;;
    esac
  elif [ ${#FILES[@]} -gt 0 ]; then
    say "tests: ${FILES[*]}"
    start=$(date +%s)
    if ./node_modules/.bin/tsx --test --test-concurrency=1 --test-timeout=$((TEST_TIMEOUT * 1000)) "${FILES[@]}"; then
      RESULTS+=("PASS  tests (${#FILES[@]} files)  $(( $(date +%s) - start ))s")
    else
      RESULTS+=("FAIL  tests (${#FILES[@]} files)  $(( $(date +%s) - start ))s")
    fi
  else
    echo
    echo "No test files named, so no tests ran. Name the files your change touches, or use --suite."
  fi
fi

say "summary"
# Every check switched off used to print an empty summary and exit 0, and a
# PARTIAL suite (run_suite's exit 3, "run me again") also exited 0, so an
# unfinished suite and a finished green one were the same signal. Exit 0 now
# means every requested check ran and passed: 1 is a failure, 3 is "not
# everything ran" (a skipped format check, an unfinished suite), 2 is that
# nothing ran at all.
if [ ${#RESULTS[@]} -eq 0 ]; then
  echo "sandbox-check: no checks ran; nothing was verified, so this is not a pass" >&2
  exit 2
fi
printf '%s\n' "${RESULTS[@]}"
incomplete=0
for line in "${RESULTS[@]}"; do
  case "$line" in
    FAIL*) exit 1 ;;
    SKIP* | PARTIAL*) incomplete=1 ;;
  esac
done
[ "$incomplete" = 1 ] && exit 3
exit 0
