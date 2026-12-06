#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
F=$(mktemp)
trap 'rm -f "$F"' EXIT
out=$(node "$D/scripts/price-watch.mjs" --file "$F" add "سماعة" --target 900)
echo "$out" | grep -q 'Added "سماعة"' || { echo FAIL add: "$out"; exit 1; }
out=$(node "$D/scripts/price-watch.mjs" --file "$F" check "سماعة" --price 1000)
echo "$out" | grep -q "first record" || { echo FAIL first: "$out"; exit 1; }
out=$(node "$D/scripts/price-watch.mjs" --file "$F" check "سماعة" --price 850)
echo "$out" | grep -q "down from 1000" || { echo FAIL drop: "$out"; exit 1; }
echo "$out" | grep -q "target hit" || { echo FAIL target: "$out"; exit 1; }
out=$(node "$D/scripts/price-watch.mjs" --file "$F" list)
echo "$out" | grep -q "last price 850" || { echo FAIL list: "$out"; exit 1; }
node "$D/scripts/price-watch.mjs" --file "$F" remove "سماعة" | grep -q "Removed" || { echo FAIL remove; exit 1; }
echo "price-watch tests: OK"
