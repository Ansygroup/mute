#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
# Fast command passes under a generous budget
node "$D/scripts/bench-startup.mjs" --runs 2 --budget-ms 60000 -- node -e "0" | grep -q "bench OK" || { echo FAIL; exit 1; }
# Impossible budget fails
node "$D/scripts/bench-startup.mjs" --runs 1 --budget-ms 1 -- node -e "0" >/dev/null 2>&1 && { echo FAIL; exit 1; }
# Missing command is a usage error
node "$D/scripts/bench-startup.mjs" >/dev/null 2>&1 && { echo FAIL; exit 1; }
echo "bench-startup tests: OK"
