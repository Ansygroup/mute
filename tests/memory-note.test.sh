#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
F=$(mktemp); trap 'rm -f "$F"' EXIT
out=$(node "$D/scripts/memory-note.mjs" --file "$F" add "يفضل القهوة سادة" --tags قهوة)
echo "$out" | grep -q "Saved note #1" || { echo FAIL add: "$out"; exit 1; }
node "$D/scripts/memory-note.mjs" --file "$F" add "بيشتغل على مدونات" >/dev/null
out=$(node "$D/scripts/memory-note.mjs" --file "$F" search "قهوة")
echo "$out" | grep -q "يفضل القهوة سادة" || { echo FAIL search: "$out"; exit 1; }
node "$D/scripts/memory-note.mjs" --file "$F" list --json | grep -q '"id": 2' || { echo FAIL list; exit 1; }
node "$D/scripts/memory-note.mjs" --file "$F" forget 1 | grep -q "Forgot note" || { echo FAIL forget; exit 1; }
node "$D/scripts/memory-note.mjs" --file "$F" search "غيرموجود" | grep -q "No matching notes" || { echo FAIL nomatch; exit 1; }
node "$D/scripts/memory-note.mjs" --file "$F" forget 99 2>&1 | grep -q "No note" || { echo FAIL badforget; exit 1; }
echo "memory-note tests: OK"
