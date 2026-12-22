#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/translate.mjs" "hello world" --fixture "$D/tests/fixtures/translate.json")
echo "$out" | grep -q "مرحبا بالعالم" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/translate.mjs" "مرحبا" --fixture "$D/tests/fixtures/translate.json" --json | grep -q '"from": "ar"' || { echo FAIL json; exit 1; }
node "$D/scripts/translate.mjs" 2>/dev/null && { echo FAIL: expected exit 1; exit 1; }
env -u MUTE_TRANSLATE_ONLINE node "$D/scripts/translate.mjs" "hello" 2>&1 | grep -q "online translation is off" || { echo FAIL: expected off by default; exit 1; }
echo "translate tests: OK"
