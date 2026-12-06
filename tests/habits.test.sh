#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
node "$D/scripts/habits.mjs" --file "$T/h.json" add "قراءة ١٠ صفحات" >/dev/null
node "$D/scripts/habits.mjs" --file "$T/h.json" check "قراءة ١٠ صفحات" >/dev/null
out=$(node "$D/scripts/habits.mjs" --file "$T/h.json" list)
echo "$out" | grep -q "\[x\] قراءة ١٠ صفحات" || { echo FAIL: "$out"; exit 1; }
echo "$out" | grep -q "streak 1" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/habits.mjs" --file "$T/h.json" check "nonexistent" 2>/dev/null && { echo FAIL: expected exit 1; exit 1; }
node "$D/scripts/habits.mjs" --file "$T/h.json" list --json | grep -q '"doneToday": true' || { echo FAIL json; exit 1; }
echo "habits tests: OK"
