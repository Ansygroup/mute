#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/seo-check.mjs" --fixture "$D/tests/fixtures/seo-page.html")
echo "$out" | grep -q "Title: مدونة أنسي" || { echo FAIL title: "$out"; exit 1; }
echo "$out" | grep -q "Missing: Social image, Twitter card" || { echo FAIL missing: "$out"; exit 1; }
node "$D/scripts/seo-check.mjs" --fixture "$D/tests/fixtures/seo-page.html" --json | grep -q '"canonical": "https://example.com/post/1"' || { echo FAIL json; exit 1; }
echo "seo-check tests: OK"
