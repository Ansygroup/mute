#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
node "$D/scripts/expenses.mjs" --file "$T/e.jsonl" add 250 "أكل" "غداء" >/dev/null
node "$D/scripts/expenses.mjs" --file "$T/e.jsonl" add 50 "مواصلات" >/dev/null
out=$(node "$D/scripts/expenses.mjs" --file "$T/e.jsonl" total)
echo "$out" | grep -q "total (all): 300 EGP" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/expenses.mjs" --file "$T/e.jsonl" list | grep -q "غداء" || { echo FAIL list; exit 1; }
node "$D/scripts/expenses.mjs" --file "$T/e.jsonl" add abc 2>/dev/null && { echo FAIL: expected exit 1; exit 1; }
node "$D/scripts/expenses.mjs" --file "$T/e.jsonl" total --json | grep -q '"أكل": 250' || { echo FAIL json; exit 1; }
echo "expenses tests: OK"
