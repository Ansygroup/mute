#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
node "$D/scripts/quick-note.mjs" --file "$T/notes.md" add "buy milk" >/dev/null
node "$D/scripts/quick-note.mjs" --file "$T/notes.md" add "راجع العرض" >/dev/null
node "$D/scripts/quick-note.mjs" --file "$T/notes.md" list | grep -q "buy milk" || { echo FAIL list; exit 1; }
node "$D/scripts/quick-note.mjs" --file "$T/notes.md" search "راجع" | grep -q "راجع العرض" || { echo FAIL search; exit 1; }
node "$D/scripts/quick-note.mjs" --file "$T/notes.md" list --json | grep -q '"text": "buy milk"' || { echo FAIL json; exit 1; }
node "$D/scripts/quick-note.mjs" --file "$T/notes.md" add 2>/dev/null && { echo FAIL: expected exit 1; exit 1; }
echo "quick-note tests: OK"
