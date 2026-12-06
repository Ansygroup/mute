#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
M=$(mktemp); trap 'rm -f "$M"' EXIT
printf '{"https://example.com/ok": 200, "https://example.com/404": 404}' > "$M"
out=$(node "$D/scripts/link-check.mjs" scan --dir "$D/tests/fixtures/links")
echo "$out" | grep -q "2 links" || { echo FAIL scan: "$out"; exit 1; }
out=$(node "$D/scripts/link-check.mjs" check --dir "$D/tests/fixtures/links" --status-map "$M")
echo "$out" | grep -q "Broken links (1/2)" || { echo FAIL check: "$out"; exit 1; }
printf '{"https://example.com/ok": 200, "https://example.com/404": 301}' > "$M"
node "$D/scripts/link-check.mjs" check --dir "$D/tests/fixtures/links" --status-map "$M" | grep -q "All links OK" || { echo FAIL allok; exit 1; }
echo "link-check tests: OK"
