#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/next-prayer.mjs" --fixture "$D/tests/fixtures/prayer-times.json" --now 13:00)
echo "$out" | grep -q "العصر (Asr) — 14:36" || { echo FAIL: "$out"; exit 1; }
echo "$out" | grep -q "ساعة و36 دقيقة" || { echo FAIL countdown: "$out"; exit 1; }
out2=$(node "$D/scripts/next-prayer.mjs" --fixture "$D/tests/fixtures/prayer-times.json" --now 19:00)
echo "$out2" | grep -q "الفجر (Fajr) — 05:00" || { echo FAIL wrap: "$out2"; exit 1; }
echo "$out2" | grep -q "10 ساعات" || { echo FAIL wrap-countdown: "$out2"; exit 1; }
node "$D/scripts/next-prayer.mjs" --fixture "$D/tests/fixtures/prayer-times.json" --now 12:00 --json | grep -q '"inMinutes": 156' || { echo FAIL json; exit 1; }
echo "next-prayer tests: OK"
