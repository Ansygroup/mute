#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/prayer-times.mjs" --fixture "$D/tests/fixtures/prayer-times.json")
echo "$out" | grep -q "الفجر (Fajr): 05:00" || { echo FAIL: "$out"; exit 1; }
echo "$out" | grep -q "Cairo, Egypt" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/prayer-times.mjs" --fixture "$D/tests/fixtures/prayer-times.json" --json | grep -q '"Maghrib"' || { echo FAIL json; exit 1; }
echo "prayer-times tests: OK"
