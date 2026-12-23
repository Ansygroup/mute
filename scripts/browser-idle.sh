#!/usr/bin/env bash
# Stop the mute-browser container after it is idle (CPU under 1%) for N seconds. Saves RAM on small servers.
# Usage: scripts/browser-idle.sh [idle_seconds]   (default 300)
IDLE_LIMIT=${1:-300}
NAME=${BROWSER_CONTAINER:-mute-browser}
should_stop() { # $1 cpu percent, $2 idle seconds so far
  awk -v c="$1" -v i="$2" -v l="$IDLE_LIMIT" 'BEGIN{exit !(c<1 && i>=l)}'
}
if [ -z "$SOURCE_ONLY" ]; then
  idle=0
  while sleep 10; do
    cpu=$(docker stats --no-stream --format '{{.CPUPerc}}' "$NAME" 2>/dev/null | tr -d '%')
    [ -z "$cpu" ] && { idle=0; continue; }
    if awk -v c="$cpu" 'BEGIN{exit !(c<1)}'; then idle=$((idle+10)); else idle=0; fi
    if should_stop "$cpu" "$idle"; then docker stop "$NAME" >/dev/null; echo "stopped $NAME after ${idle}s idle"; idle=0; fi
  done
fi
