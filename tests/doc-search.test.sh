#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/doc-search.mjs" --dir "$D/tests/fixtures/docs" "قهوة")
echo "$out" | grep -q "a.md" || { echo FAIL rank: "$out"; exit 1; }
node "$D/scripts/doc-search.mjs" --dir "$D/tests/fixtures/docs" "رياضة" --json | grep -q '"file": "b.md"' || { echo FAIL json; exit 1; }
node "$D/scripts/doc-search.mjs" --dir "$D/tests/fixtures/docs" "مشموجود" | grep -q "No results" || { echo FAIL none; exit 1; }
E=$(mktemp -d)
node "$D/scripts/doc-search.mjs" --dir "$E" "قهوة" 2>&1 | grep -q "no .md/.txt files" || { echo FAIL emptydir; exit 1; }
rm -rf "$E"
echo "doc-search tests: OK"
