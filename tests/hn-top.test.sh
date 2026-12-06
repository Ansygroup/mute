#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/hn-top.mjs" --fixture "$D/tests/fixtures/hn-top.json")
echo "$out" | grep -q "1. Test story (321 pts, 45 comments)" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/hn-top.mjs" --fixture "$D/tests/fixtures/hn-top.json" --json | grep -q '"score": 321' || { echo FAIL json; exit 1; }
echo "hn-top tests: OK"
