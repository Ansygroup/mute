#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/hijri-date.mjs" --date 2025-01-01)
echo "$out" | grep -q "1 Rajab 1446" || { echo FAIL: "$out"; exit 1; }
echo "$out" | grep -q "رجب" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/hijri-date.mjs" --date 2026-02-18 --json | grep -q '"monthName": "Ramadan"' || { echo FAIL; exit 1; }
node "$D/scripts/hijri-date.mjs" --date not-a-date 2>/dev/null && { echo FAIL: expected exit 1; exit 1; }
echo "hijri-date tests: OK"
