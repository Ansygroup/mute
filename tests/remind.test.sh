#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
node "$D/scripts/remind.mjs" --file "$T/r.json" add "ادفع الفاتورة" --in 30m >/dev/null
out=$(node "$D/scripts/remind.mjs" --file "$T/r.json" list)
echo "$out" | grep -q "ادفع الفاتورة" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/remind.mjs" --file "$T/r.json" add "x" 2>/dev/null && { echo FAIL: expected exit 1; exit 1; }
node "$D/scripts/remind.mjs" --file "$T/r.json" list --json | grep -q '"done": false' || { echo FAIL json; exit 1; }
echo "remind tests: OK"
