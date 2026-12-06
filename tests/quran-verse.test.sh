#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/quran-verse.mjs" --fixture "$D/tests/fixtures/quran-ayah.json")
echo "$out" | grep -q "Al-Baqara 2:255" || { echo FAIL: "$out"; exit 1; }
echo "$out" | grep -q "en.sahih" || { echo FAIL: "$out"; exit 1; }
node "$D/scripts/quran-verse.mjs" --fixture "$D/tests/fixtures/quran-ayah.json" --json | grep -q '"numberInSurah"\|reference' || { echo FAIL; exit 1; }
node "$D/scripts/quran-verse.mjs" --ayah 0 2>/dev/null && { echo FAIL: expected exit 1; exit 1; }
echo "quran-verse tests: OK"
