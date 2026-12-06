#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/hadith.mjs")
echo "$out" | grep -q "حديث اليوم" || { echo FAIL: "$out"; exit 1; }
echo "$out" | grep -qE "رواه|متفق عليه" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/hadith.mjs" --json | grep -q '"dayOfYear"' || { echo FAIL json; exit 1; }
echo "hadith tests: OK"
