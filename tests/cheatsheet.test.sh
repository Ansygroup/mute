#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
out=$(node "$D/scripts/cheatsheet.mjs" git)
echo "$out" | grep -q "## git" || { echo FAIL header: "$out"; exit 1; }
echo "$out" | grep -q "git log --oneline" || { echo FAIL entry: "$out"; exit 1; }
out2=$(node "$D/scripts/cheatsheet.mjs" --list)
echo "$out2" | grep -q "ffmpeg" || { echo FAIL list: "$out2"; exit 1; }
node "$D/scripts/cheatsheet.mjs" tar --json | grep -q "tar -xzf" || { echo FAIL json; exit 1; }
node "$D/scripts/cheatsheet.mjs" nope 2>/dev/null && { echo FAIL unknown; exit 1; }
echo "cheatsheet tests: OK"
