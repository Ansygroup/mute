#!/usr/bin/env bash
# The crews folder is told, never inferred (see scripts/crew-run.mjs). In the image the default is
# /opt/mute/.agents/crews; here the test points at the repository's own folder, which has the same
# shape: a folder holding content.json.
D=$(cd "$(dirname "$0")/.." && pwd)
export MUTE_CREWS_DIR="$D/.agents/crews"
out=$(node "$D/scripts/crew-run.mjs" plan "أخبار التقنية")
echo "$out" | grep -q 'Crew "content"' || { echo FAIL plan: "$out"; exit 1; }
echo "$out" | grep -q "3. Reviewer" || { echo FAIL steps: "$out"; exit 1; }
out=$(node "$D/scripts/crew-run.mjs" step --crew content --role Researcher --input "test topic")
echo "$out" | grep -q "Role: Researcher" || { echo FAIL step: "$out"; exit 1; }
node "$D/scripts/crew-run.mjs" plan "اختبار" --json | grep -q '"step": 3' || { echo FAIL json; exit 1; }
out=$(node "$D/scripts/crew-run.mjs" plan "x" --dir /nonexistent-crews 2>&1) && { echo FAIL missing-dir: "$out"; exit 1; }
echo "$out" | grep -q "crews folder not found" || { echo FAIL missing-dir-message: "$out"; exit 1; }
echo "crew-run tests: OK"
