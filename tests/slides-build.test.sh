#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp); trap 'rm -f "$T"' EXIT
out=$(node "$D/scripts/slides-build.mjs" --file "$D/tests/fixtures/deck.md" --out "$T" --rtl --title "اختبار")
echo "$out" | grep -q "Built deck: 2 slides" || { echo FAIL build: "$out"; exit 1; }
grep -q 'dir="rtl"' "$T" || { echo FAIL rtl; exit 1; }
grep -q '<h1>مرحبا</h1>' "$T" || { echo FAIL h1; exit 1; }
grep -q "prefers-reduced-motion" "$T" || { echo FAIL motion; exit 1; }
E=$(mktemp); printf "" > "$E"
node "$D/scripts/slides-build.mjs" --file "$E" --out "$T" 2>&1 | grep -q "no slides" || { echo FAIL empty; exit 1; }
rm -f "$E"
echo "slides-build tests: OK"
