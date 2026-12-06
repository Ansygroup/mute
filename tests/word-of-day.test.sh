#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/word-of-day.mjs")
echo "$out" | grep -q "Word of the day:" || { echo FAIL: "$out"; exit 1; }
echo "$out" | grep -q "المعنى:" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/word-of-day.mjs" --json | grep -q '"example"' || { echo FAIL json; exit 1; }
echo "word-of-day tests: OK"
