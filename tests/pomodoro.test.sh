#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/pomodoro.mjs" --work 25 --break 5 --cycles 2 --start 09:00)
echo "$out" | grep -q "09:00-09:25  focus 1" || { echo FAIL: "$out"; exit 1; }
echo "$out" | grep -q "09:25-09:30  break" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/pomodoro.mjs" --cycles 1 --json | grep -q '"work": 25' || { echo FAIL json; exit 1; }
node "$D/scripts/pomodoro.mjs" --start bad 2>/dev/null && { echo FAIL: expected exit 1; exit 1; }
echo "pomodoro tests: OK"
