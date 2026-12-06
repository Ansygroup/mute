#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/adhkar.mjs" --morning)
echo "$out" | grep -q "أذكار الصباح" || { echo FAIL: "$out"; exit 1; }
echo "$out" | grep -q "سبحان الله وبحمده (100x)" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/adhkar.mjs" --evening --json | grep -q "أعوذ بكلمات الله التامات" || { echo FAIL json; exit 1; }
node "$D/scripts/adhkar.mjs" --nonsense 2>/dev/null && { echo FAIL: expected exit 1; exit 1; }
echo "adhkar tests: OK"
