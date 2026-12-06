#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp); trap 'rm -f "$T"' EXIT
cat > "$T" <<'LOG'
abc1234 feat: add dark mode
def5678 fix(login): handle empty password
ghi9012 some other change
LOG
out=$(node "$D/scripts/changelog-gen.mjs" --file "$T")
echo "$out" | grep -q "## Features" || { echo FAIL feat: "$out"; exit 1; }
echo "$out" | grep -q "## Fixes" || { echo FAIL fix: "$out"; exit 1; }
echo "$out" | grep -q "## Other" || { echo FAIL other: "$out"; exit 1; }
node "$D/scripts/changelog-gen.mjs" --file "$T" --json | grep -q '"handle empty password"' || { echo FAIL json; exit 1; }
echo "changelog-gen tests: OK"
