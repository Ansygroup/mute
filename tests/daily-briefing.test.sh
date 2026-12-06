#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
printf 'buy milk\n# comment\nreview PR\n' > "$T/tasks.txt"
printf -- '- [2026-11-29T08:00:00Z] new idea note\n' > "$T/notes.md"
out=$(node "$D/scripts/daily-briefing.mjs" --city Cairo --fixture "$D/tests/fixtures/weather.json" --tasks "$T/tasks.txt" --notes "$T/notes.md")
echo "$out" | grep -q "28C" || { echo FAIL: "$out"; exit 1; }
echo "$out" | grep -q "buy milk" || { echo FAIL: "$out"; exit 1; }
echo "$out" | grep -q "new idea note" || { echo FAIL notes: "$out"; exit 1; }
node "$D/scripts/daily-briefing.mjs" --fixture "$D/tests/fixtures/weather.json" --json | grep -q '"tempC": 28' || { echo FAIL; exit 1; }
echo "daily-briefing tests: OK"
