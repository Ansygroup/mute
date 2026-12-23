#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
python3 -m http.server 4399 >/dev/null 2>&1 & P=$!; sleep 1
MUTE_URL=http://localhost:4399 bash "$D/scripts/smoke.sh" 3 | grep -q "smoke OK" || { kill $P; echo FAIL; exit 1; }
kill $P; MUTE_URL=http://localhost:4398 bash "$D/scripts/smoke.sh" 1 | grep -q FAIL || { echo FAIL; exit 1; }
echo "smoke tests: OK"
