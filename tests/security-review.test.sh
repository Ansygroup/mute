#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/security-review.mjs" --mail "$D/tests/fixtures/security-notices.json" --devices "$D/tests/fixtures/known-devices.json" --now 2026-12-08T06:00:00Z)
echo "$out" | grep -q "2 of 5 access notices" || { echo "FAIL verdict: $out"; exit 1; }
echo "$out" | grep -q "FLAGGED" || { echo "FAIL no flag: $out"; exit 1; }
echo "$out" | grep -q "known city: Cairo" || { echo "FAIL known city: $out"; exit 1; }
# The password change from an unknown source must be listed before the recovery phone addition.
order=$(echo "$out" | sed -n '/Most serious first/,$p')
first=$(echo "$order" | sed -n '2p')
echo "$first" | grep -q "password" || { echo "FAIL order: $first"; exit 1; }
echo "$out" | grep -q "cannot prove" || { echo "FAIL limits: $out"; exit 1; }
# With no mailbox connected it must refuse to give a clean bill of health.
empty=$(node "$D/scripts/security-review.mjs")
echo "$empty" | grep -q "cannot tell you" || { echo "FAIL empty: $empty"; exit 1; }
# Machine use.
node "$D/scripts/security-review.mjs" --mail "$D/tests/fixtures/security-notices.json" --devices "$D/tests/fixtures/known-devices.json" --now 2026-12-08T06:00:00Z --json | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const o=JSON.parse(s);if(o.flagged.length!==2)process.exit(1);if(o.rows.length!==5)process.exit(1)})' || { echo FAIL json; exit 1; }
echo "security-review tests: OK"
