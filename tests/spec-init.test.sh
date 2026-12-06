#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
out=$(node "$D/scripts/spec-init.mjs" new "ميزة-تجريبية" --dir "$T")
echo "$out" | grep -q "Created spec" || { echo FAIL new: "$out"; exit 1; }
node "$D/scripts/spec-init.mjs" check --dir "$T/ميزة-تجريبية" | grep -q "passed all checks" || { echo FAIL check; exit 1; }
mkdir "$T/ناقصة"
node "$D/scripts/spec-init.mjs" check --dir "$T/ناقصة" | grep -q "Missing" || { echo FAIL missing; exit 1; }
node "$D/scripts/spec-init.mjs" check --dir "$T/مش-موجود" 2>&1 | grep -q "usage" || { echo FAIL nodir; exit 1; }
echo "spec-init tests: OK"
