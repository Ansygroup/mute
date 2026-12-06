#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(mktemp)
trap 'rm -f "$out"' EXIT
node "$D/scripts/perf-report.mjs" --runs 1 >"$out" 2>&1
status=0
grep -q "perf-report: OK" "$out" || status=1
grep -q "== dep-audit" "$out" || status=1
if [ "$status" -ne 0 ]; then
  # The numbers are the point: print them, not just the word FAIL.
  grep -E "^(== |dependencies=|heavy deps|node_modules=|dep-audit|perf-report:)" "$out" || cat "$out"
  echo FAIL
  exit 1
fi
echo "perf-report tests: OK"
