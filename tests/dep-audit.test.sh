#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
# Fixture package with 2 deps, one heavy-flagged, small fake node_modules
mkdir -p "$T/node_modules/@huggingface/transformers" "$T/node_modules/tinydep"
echo '{"name":"x","dependencies":{"@huggingface/transformers":"1.0.0","tinydep":"1.0.0"}}' > "$T/package.json"
head -c 2048 /dev/zero > "$T/node_modules/tinydep/a.js"
head -c 4096 /dev/zero > "$T/node_modules/@huggingface/transformers/a.js"
# Passes with generous budgets and flags the heavy dep
node "$D/scripts/dep-audit.mjs" --root "$T" --count-budget 10 --size-budget-mb 100 | grep -q "dep-audit OK" || { echo FAIL; exit 1; }
node "$D/scripts/dep-audit.mjs" --root "$T" --count-budget 10 --size-budget-mb 100 | grep -q "@huggingface/transformers" || { echo FAIL; exit 1; }
# Fails over count budget
node "$D/scripts/dep-audit.mjs" --root "$T" --count-budget 1 >/dev/null 2>&1 && { echo FAIL; exit 1; }
# Fails over size budget
node "$D/scripts/dep-audit.mjs" --root "$T" --size-budget-mb 0 >/dev/null 2>&1 && { echo FAIL; exit 1; }
echo "dep-audit tests: OK"
