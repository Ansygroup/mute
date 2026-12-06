#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/cron-explain.mjs" "*/15 9-17 * * 1-5")
echo "$out" | grep -q "every 15 minutes" || { echo FAIL minute: "$out"; exit 1; }
echo "$out" | grep -q "every hour from 9 to 17" || { echo FAIL hour: "$out"; exit 1; }
echo "$out" | grep -q "on Monday and Tuesday and Wednesday and Thursday and Friday" || { echo FAIL dow: "$out"; exit 1; }
out2=$(node "$D/scripts/cron-explain.mjs" "30 8 1 jan *" --json)
echo "$out2" | grep -q '"at minute 30"\|at minute 30' || { echo FAIL json-min: "$out2"; exit 1; }
echo "$out2" | grep -q "January" || { echo FAIL month: "$out2"; exit 1; }
out3=$(node "$D/scripts/cron-explain.mjs" "0 9 * * *" --next 3)
[ "$(echo "$out3" | grep -c '^- 20')" = "3" ] || { echo FAIL next: "$out3"; exit 1; }
echo "cron-explain tests: OK"
