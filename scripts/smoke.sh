#!/usr/bin/env bash
# Smoke test: wait until Mute answers HTTP 200. Usage: smoke.sh [tries] (2s apart)
URL=${MUTE_URL:-http://localhost:4310}
for i in $(seq 1 "${1:-30}"); do c=$(curl -s -o /dev/null -w "%{http_code}" "$URL" || true); [ "$c" = 200 ] && echo "smoke OK" && exit 0; sleep 2; done
echo "smoke FAIL ($c)"; exit 1
