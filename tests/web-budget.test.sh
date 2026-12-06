#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/dist/assets"
head -c 1048576 /dev/zero > "$T/dist/assets/app.js"
# Passes under a generous budget
node "$D/scripts/web-budget.mjs" --dist "$T/dist" --budget-mb 5 | grep -q "web-budget OK" || { echo FAIL; exit 1; }
# Fails over budget
node "$D/scripts/web-budget.mjs" --dist "$T/dist" --budget-mb 0 >/dev/null 2>&1 && { echo FAIL; exit 1; }
# Missing dist is a usage error
node "$D/scripts/web-budget.mjs" --dist "$T/nope" >/dev/null 2>&1 && { echo FAIL; exit 1; }
echo "web-budget tests: OK"
