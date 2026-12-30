#!/bin/bash
# Zero talk launcher (original): local Qwen via llama.cpp + Mute.
# Loopback only, free, no account/key/money. Ctrl-C stops both.
# Model: Qwen2.5-0.5B-Instruct Q4_K_M already on this machine
# (~/workspace/local-llm). Qwen3.5-0.8B measured ~1 tok/s + <think>
# swallowing the reply, so it is not the talk model; see ZERO-TALK.md.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LLAMA_BIN="$HOME/workspace/local-llm/bin/llama-b13709/llama-server"
MODEL="${ZERO_MODEL:-$HOME/workspace/local-llm/models/qwen2.5-1.5b-instruct-q4_k_m.gguf}"
MODEL_PORT="${ZERO_MODEL_PORT:-18080}"
MUTE_PORT="${MUTE_PORT:-8765}"

nice -n 5 "$LLAMA_BIN" -m "$MODEL" --host 127.0.0.1 --port "$MODEL_PORT" \
  -t 2 -tb 2 -c 2048 --parallel 1 --no-webui \
  > "$ROOT/zero-talk/llama-server.log" 2>&1 &
LLAMA_PID=$!
trap 'kill "$LLAMA_PID" 2>/dev/null' EXIT INT TERM

for _ in $(seq 1 60); do
  curl -s --max-time 2 "http://127.0.0.1:$MODEL_PORT/health" | grep -q ok && break
  sleep 1
done
echo "llama-server pid=$LLAMA_PID on 127.0.0.1:$MODEL_PORT"
echo "Mute on 127.0.0.1:$MUTE_PORT with MUTE_LOCAL_MODEL_PORT=$MODEL_PORT"
cd "$ROOT"
BIN="./mute"
[ -x "./zero-talk/mute-zero" ] && BIN="./zero-talk/mute-zero"
MUTE_LOCAL_MODEL_PORT="$MODEL_PORT" MUTE_PORT="$MUTE_PORT" MUTE_NO_OPEN=1 "$BIN"
