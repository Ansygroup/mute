#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/lead-score.mjs" score --outdated 1 --mobile 1 --seo 1 --services 1 --conversion 1 --contact 1)
echo "$out" | grep -q "Score: 100/100 — High-potential lead" || { echo FAIL full: "$out"; exit 1; }
out=$(node "$D/scripts/lead-score.mjs" score --outdated 1 --seo 1 --conversion 1)
echo "$out" | grep -q "Score: 60/100 — Medium-potential lead" || { echo FAIL mid: "$out"; exit 1; }
node "$D/scripts/lead-score.mjs" score --seo 1 --json | grep -q '"score": 20' || { echo FAIL json; exit 1; }
out=$(node "$D/scripts/lead-score.mjs" score --outdated 9 --mobile -3)
echo "$out" | grep -q "Score: 20/100" || { echo FAIL clamp: "$out"; exit 1; }
echo "lead-score tests: OK"
