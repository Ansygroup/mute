#!/bin/bash
# Usage: run-bench.sh MODEL PORT LABEL [MMPROJ]
set -u
BIN=~/workspace/local-llm/bin/llama-b13709/llama-server
MODEL=$1; PORT=$2; LABEL=$3; MMPROJ=${4:-}
DIR=~/workspace/accel-2026-12-26/52-qwen35-download
ARGS=(-m "$MODEL" -t 2 -tb 2 -c 2048 --host 127.0.0.1 --port "$PORT" -np 1 --no-webui)
[ -n "$MMPROJ" ] && ARGS+=(--mmproj "$MMPROJ")
START=$(date +%s.%N)
"$BIN" "${ARGS[@]}" > "$DIR/server-$LABEL.log" 2>&1 &
PID=$!
for i in $(seq 1 120); do
  if curl -s --max-time 2 "http://127.0.0.1:$PORT/health" | grep -q '"status":"ok"'; then break; fi
  kill -0 $PID 2>/dev/null || { echo "SERVER DIED"; tail -20 "$DIR/server-$LABEL.log"; exit 1; }
  sleep 1
done
END=$(date +%s.%N)
python3 -c "import sys; print(f'load_s={float(sys.argv[1])-float(sys.argv[2]):.2f}')" "$END" "$START"
echo "rss_kb_before=$(awk '/VmRSS/{print $2}' /proc/$PID/status)"
python3 "$DIR/bench.py" "$PORT" "$LABEL" | tee "$DIR/bench-$LABEL.txt"
echo "rss_kb_after=$(awk '/VmRSS/{print $2}' /proc/$PID/status)"
kill $PID 2>/dev/null; wait $PID 2>/dev/null
echo "server stopped"
