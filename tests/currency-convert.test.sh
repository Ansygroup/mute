#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/currency-convert.mjs" --fixture "$D/tests/fixtures/exchange-rates.json" --amount 100 --from USD --to EGP)
echo "$out" | grep -q "100 USD = " || { echo FAIL: "$out"; exit 1; }
echo "$out" | grep -q "EGP" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/currency-convert.mjs" --fixture "$D/tests/fixtures/exchange-rates.json" --amount 5 --from USD --to EGP --json | grep -q '"rate"' || { echo FAIL json; exit 1; }
node "$D/scripts/currency-convert.mjs" --fixture "$D/tests/fixtures/exchange-rates.json" --to XXX 2>/dev/null && { echo FAIL: expected exit 1; exit 1; }
echo "currency-convert tests: OK"
