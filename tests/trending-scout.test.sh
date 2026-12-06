#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/trending-scout.mjs" --fixture "$D/tests/fixtures/trending.html" --limit 5)
echo "$out" | grep -q "demo/alpha" || { echo FAIL; exit 1; }
echo "$out" | grep -q "(+512)" || { echo FAIL; exit 1; }
echo "$out" | grep -q "\[TypeScript\]" || { echo FAIL; exit 1; }
node "$D/scripts/trending-scout.mjs" --fixture "$D/tests/fixtures/trending.html" --json | grep -q '"repo": "demo/beta"' || { echo FAIL; exit 1; }
echo "trending-scout tests: OK"
