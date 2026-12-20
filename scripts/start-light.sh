#!/usr/bin/env bash
# Start Mute with the idle browser-container stopper in the background.
set -euo pipefail
PORT=${PORT:-4310}
if curl -s -o /dev/null "http://localhost:$PORT"; then echo "Mute already running on $PORT"; exit 0; fi
D=$(cd "$(dirname "$0")" && pwd)
bash "$D/browser-idle.sh" & I=$!
trap "kill $I 2>/dev/null || true" EXIT
pnpm start
