#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(echo '{"a": 1, "b": [2, 3,], "c": "x' | node "$D/scripts/json-fix.mjs")
echo "$out" | grep -q '"a": 1' || { echo FAIL basic: "$out"; exit 1; }
echo "$out" | grep -q '"c": "x"' || { echo FAIL string: "$out"; exit 1; }
echo '{"ok": true' | node "$D/scripts/json-fix.mjs" --compact | grep -q '{"ok":true}' || { echo FAIL close; exit 1; }
printf 'prose\n```json\n{"x": [1, 2}\n```' | node "$D/scripts/json-fix.mjs" --compact | grep -q '{"x":\[1,2\]}' || { echo FAIL fence; exit 1; }
echo 'no json here' | node "$D/scripts/json-fix.mjs" 2>/dev/null && { echo FAIL nojson; exit 1; }
echo "json-fix tests: OK"
