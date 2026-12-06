#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/src"
printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M1 1h1"/></svg>' > "$T/src/heart.svg"
out=$(node "$D/scripts/icon-get.mjs" get heart --from-dir "$T/src" --dir "$T/out")
echo "$out" | grep -q "Downloaded heart.svg" || { echo FAIL get: "$out"; exit 1; }
echo "$out" | grep -q "ISC" || { echo FAIL license: "$out"; exit 1; }
node "$D/scripts/icon-get.mjs" check --dir "$T/out" | grep -q "1 icons" || { echo FAIL check; exit 1; }
node "$D/scripts/icon-get.mjs" get "BAD;rm" --from-dir "$T/src" --dir "$T/out" 2>&1 | grep -q "bad icon name" || { echo FAIL sanitize; exit 1; }
echo "icon-get tests: OK"
