#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/crew-run.mjs" plan "أخبار التقنية")
echo "$out" | grep -q 'Crew "content"' || { echo FAIL plan: "$out"; exit 1; }
echo "$out" | grep -q "3. Reviewer" || { echo FAIL steps: "$out"; exit 1; }
out=$(node "$D/scripts/crew-run.mjs" step --crew content --role Researcher --input "test topic")
echo "$out" | grep -q "Role: Researcher" || { echo FAIL step: "$out"; exit 1; }
node "$D/scripts/crew-run.mjs" plan "اختبار" --json | grep -q '"step": 3' || { echo FAIL json; exit 1; }
echo "crew-run tests: OK"
