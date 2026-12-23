#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd); F=$D/.agents/skills/mute-light-ops/SKILL.md
head -1 "$F" | grep -q "^---$" && grep -q "^name: mute-light-ops$" "$F" || { echo FAIL; exit 1; }
for s in start-light smoke test-parallel; do grep -q "$s" "$F" && [ -f "$D/scripts/$s.sh" ] || { echo "FAIL $s"; exit 1; }; done
echo "skill tests: OK"
