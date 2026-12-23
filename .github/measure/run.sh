#!/usr/bin/env bash
# Measures the numbers the owner asked for on a CI runner:
#   1. boot to first message
#   2. idle RSS after 5 minutes
#   3. peak RAM and CPU during a real task
#   4. what the idle RSS is made of (Node's own report: heap, malloced, handles)
#   5. every error, by severity
# Writes measure/numbers.json and keeps measure/server.log as the evidence.
set -u

# Two modes, two rows, two baselines. A bare `tsx src/server/index.ts` used to start the Vite
# dev bundler because NODE_ENV was unset, so the run measured a development server and was
# read as production: 2,664 file watchers looked like a leak in the product. The mode is now
# named on the command line, sets NODE_ENV, and is checked against its own baseline.
mode="${1:-production}"
case "$mode" in
  production | development) ;;
  *)
    echo "run.sh: the mode must be production or development, not '$mode'" >&2
    exit 2
    ;;
esac
export NODE_ENV="$mode"

out="${GITHUB_WORKSPACE:-$PWD}/measure"
probe="$(cd "$(dirname "$0")" && pwd)/handle-probe.mjs"
baselines="$(cd "$(dirname "$0")" && pwd)/baselines.json"
mkdir -p "$out"
base="http://127.0.0.1:4310"
log="$out/server-$mode.log"
# Events that report a decision, not a failure. A tool schema the model could not satisfy is
# printed on purpose so the shape can be inspected, and counting it as an error made the row
# read four failures that never happened.
informational_events='tool_schema'
steps="$out/steps-$mode.txt"
token="${MUTE_AUTH_TOKEN:-measuretoken0123456789abcdefghijklmnopqrstuvwxyz}"
task_text="${MEASURE_TASK:-Reply with the single word: ready}"

rss_kb() { # the server and its direct children
  ps -o rss= -p "$1" $(pgrep -P "$1" 2>/dev/null | tr '\n' ' ') 2>/dev/null |
    awk '{s+=$1} END {print s+0}'
}

cpu_pct() {
  ps -o %cpu= -p "$1" $(pgrep -P "$1" 2>/dev/null | tr '\n' ' ') 2>/dev/null |
    awk '{s+=$1} END {printf "%.1f", s+0}'
}

say() { echo "$1" | tee -a "$steps"; }

say "mode: $mode (NODE_ENV=$NODE_ENV)"
say "hardware: $(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2 | sed 's/^ *//') | $(nproc) cpus | $(awk '/MemTotal/{printf "%.1f GB", $2/1048576}' /proc/meminfo)"

# --- 1. boot -----------------------------------------------------------------
start=$(date +%s%3N)
# --import loads the probe before the server, so every file watcher is counted with the
# stack that asked for it. The report's `fs_event` count says how many, never who.
node --experimental-transform-types --report-on-signal --report-signal=SIGUSR2 \
  --report-directory="$out" --import "$probe" \
  src/server/index.ts >"$log" 2>&1 &
server=$!
say "server pid $server"

ready_ms=""
for _ in $(seq 1 180); do
  if grep -qi "Mute is ready" "$log"; then
    ready_ms=$(($(date +%s%3N) - start))
    break
  fi
  if ! kill -0 "$server" 2>/dev/null; then
    say "server exited during boot"
    tail -20 "$log" >"$out/boot-failure.txt" 2>/dev/null
    break
  fi
  sleep 1
done
say "ready after ${ready_ms:-?} ms"

first_message_ms=""
reply=""
task_peak_rss=""
task_peak_cpu=""
turn_status=""

# One fixed word per reason, so a row written today and a row written next month say the
# same thing: unmeasured-no-key, unmeasured-quota, unmeasured-over-budget, or bare
# unmeasured when a ceiling exists and nothing was measured against it. The task phase runs
# for development too: without it a development peak can never exist, and a ceiling that
# nothing can ever be measured against protects nothing.
task_state=""
task_calls=""
measure_provider=""
measure_model=""
if [ -z "${GOOGLE_API_KEY:-}${GROQ_API_KEY:-}" ]; then
  task_state="unmeasured-no-key"
  say "the task numbers are not measured: unmeasured-no-key"
elif [ -z "$ready_ms" ]; then
  say "the server did not become ready; the task numbers are not measured"
elif [ -n "${MEASURE_SKIP_TASK:-}" ]; then
  task_state="unmeasured-over-budget"
  say "the task numbers are not measured: unmeasured-over-budget"
else
  # The provider is whichever key the run was given. Groq was the only one wired when this was
  # written, and the Groq key in this repository is empty, so every row carried request_failed=1.
  if [ -n "${GOOGLE_API_KEY:-}" ]; then
    measure_provider=google
    measure_key=$GOOGLE_API_KEY
  else
    measure_provider=groq
    measure_key=$GROQ_API_KEY
  fi
  auth="Authorization: Bearer $token"
  curl -s -o /dev/null -X POST -H "$auth" -H 'content-type: application/json' \
    --data "$(jq -nc --arg p "$measure_provider" --arg k "$measure_key" '{provider:$p,key:$k}')" \
    "$base/api/models/keys"
  # The model is taken from the catalog rather than hardcoded, so a provider whose model names
  # change does not silently turn every row into a null.
  measure_model=$(curl -s -H "$auth" "$base/api/models" | jq -r --arg p "$measure_provider" \
    '[.connections[]? | select(.provider==$p) | .models[].id] | first // empty')
  connection=""
  if command -v psql >/dev/null 2>&1; then
    connection=$(psql "$DATABASE_URL" -tA -c \
      "select id from model_connections where provider='$measure_provider' order by created_at desc limit 1" 2>/dev/null)
  fi
  if [ -n "$connection" ] && [ -n "$measure_model" ]; then
    curl -s -o /dev/null -X PUT -H "$auth" -H 'content-type: application/json' \
      --data "$(jq -nc --arg c "$connection" --arg m "$measure_model" '{connectionId:$c,modelId:$m,effort:"off"}')" \
      "$base/api/models/selection"

    # --- 3. peak RAM and CPU while a real task runs -------------------------
    first=$(date +%s%3N)
    turn=$(curl -s -X POST -H "$auth" -H 'content-type: application/json' \
      --data "$(jq -nc --arg t "$task_text" '{text:$t}')" "$base/api/messages" | jq -r '.turnId // empty')
    peak_rss=0
    peak_cpu=0
    for _ in $(seq 1 2400); do
      r=$(rss_kb "$server")
      c=$(cpu_pct "$server")
      [ "$r" -gt "$peak_rss" ] 2>/dev/null && peak_rss=$r
      awk -v a="$c" -v b="$peak_cpu" 'BEGIN{exit !(a>b)}' && peak_cpu=$c
      turn_status=$(psql "$DATABASE_URL" -tA -c "select status from turns where id='$turn'" 2>/dev/null | tr -d '[:space:]')
      case "$turn_status" in succeeded | failed | error | cancelled) break ;; esac
      sleep 0.5
    done
    task_peak_rss=$peak_rss
    task_peak_cpu=$peak_cpu
    # How many model calls the one request actually made. This is a fact about the turn,
    # not a fault in the measurement: it is recorded in the row, never hidden.
    if [ -n "$turn" ]; then
      task_calls=$(psql "$DATABASE_URL" -tA -c \
        "select count(*) from model_usage where turn_id='$turn'" 2>/dev/null | tr -d '[:space:]')
      turn_error=$(psql "$DATABASE_URL" -tA -c \
        "select left(coalesce(error,''),200) from turns where id='$turn'" 2>/dev/null)
      if printf '%s' "$turn_error" | grep -qiE '429|rate.?limit|quota|FREE_LIMIT|too many requests'; then
        # A refusal is not a failed measurement, it is a measurement that did not happen.
        task_state="unmeasured-quota"
        task_peak_rss=""
        say "the task numbers are not measured: unmeasured-quota"
      fi
    fi
    if [ -n "$turn_status" ]; then
      first_message_ms=$(($(date +%s%3N) - first))
      reply=$(psql "$DATABASE_URL" -tA -c \
        "select left(replace(coalesce(text,''),E'\n',' '),120) from messages where role='assistant' order by created_at desc limit 1" 2>/dev/null)
    fi

    # --- the marks a person waits for, on the same server and the same provider --
    # T1, T2 and T3 come from /api/timings, the same source the owner's machine
    # reads, so a runner row and a local row are the same measurement. The probe
    # reports a mark that never arrived as null instead of inventing one.
    # Three more requests on top of the turn. The development row is held to one request,
    # so it keeps no marks rather than a larger bill.
    if [ "$mode" = production ]; then
      pnpm exec tsx scripts/first-reply-probe.mts --base-url "$base" --token "$token" \
        --class A --runs 3 --wait-ms 120000 >"$out/first-reply-$mode.json" 2>"$out/first-reply-$mode.err" ||
        say "first-reply probe did not finish; the marks are in first-reply-$mode.err"
    fi
  else
    say "no $measure_provider connection row or model; the task numbers are not measured"
  fi
fi

# --- the idle memory report ------------------------------------------------
# This is a helper, and it is defined here because the timeline calls it: bash runs a
# script top to bottom, so a function defined after its call does not exist yet, and the
# first run recorded a null breakdown for exactly that reason.
# Node writes its own report on SIGUSR2: heap, malloced memory and libuv handles, and
# each handle carries its own type. The report also carries the process environment, so
# only the numbers are kept and the report itself is deleted before anything is uploaded.
samples="$out/memory-$mode.json"
printf '[]\n' >"$samples"

memory_sample() { # label
  kill -USR2 "$server" 2>/dev/null || return 0
  report=""
  for _ in $(seq 1 20); do
    report=$(ls -t "$out"/report.*.json 2>/dev/null | head -1)
    [ -n "$report" ] && break
    sleep 0.5
  done
  [ -n "$report" ] || return 0
  sample=$(jq -s --arg sample_label "$1" --argjson sample_at "$(($(date +%s%3N) - start))" '.[-1] | {
      "label": $sample_label,
      "at_ms": $sample_at,
      "rss_kb": ((.resourceUsage.rss // 0) / 1024 | floor),
      "peak_rss_kb": ((.resourceUsage.maxRss // 0) / 1024 | floor),
      "heap_total_kb": (.javascriptHeap.totalMemory / 1024 | floor),
      "heap_used_kb": (.javascriptHeap.usedMemory / 1024 | floor),
      "heap_committed_kb": (.javascriptHeap.totalCommittedMemory / 1024 | floor),
      "malloced_kb": (.javascriptHeap.mallocedMemory / 1024 | floor),
      "libuv_handles": ((.libuv // []) | length),
      "handle_types": ((.libuv // []) | group_by(.type) | map({key: (.[0].type // "unknown"), value: length}) | from_entries),
      "workers": ((.workers // []) | length)
    }' "$report")
  rm -f "$report"
  [ -n "$sample" ] || return 0
  jq --argjson sample "$sample" '. + [$sample]' "$samples" >"$samples.next" && mv "$samples.next" "$samples"
  # The types by name, not just the total: a thousand sockets and a thousand watchers are
  # two different problems, and the total alone cannot tell them apart.
  say "handles $1: $(jq -c '.handle_types' <<<"$sample")"
  say "watchers $1: $(grep -o '\[watch-probe\] summary.*' "$log" | tail -1)"
}

# --- 2. idle memory over time ------------------------------------------------
# One sample proves nothing: a number at six seconds cannot tell a leak from a warm-up.
# Three samples on an idle server can. If the handle count climbs while nothing is being
# asked of it, that is a leak with numbers attached, and the handle types say who owns it.
if [ -n "$ready_ms" ]; then
  memory_sample boot
  sleep 300
  idle_rss=$(rss_kb "$server")
  memory_sample after_5min
  # The second idle sample is for a leak: it costs ten minutes and only the production row
  # needs it, so the development row stops at five.
  if [ "$mode" = production ]; then
    sleep 600
    memory_sample after_15min
    # A ten-minute sample said "no growth"; that cannot clear a leak whose cycle is longer.
    # The hour is the row that can: four idle samples, 5, 15, 30 and 60 minutes in.
    sleep 900
    memory_sample after_30min
    sleep 1800
    memory_sample after_60min
  fi
else
  idle_rss=""
fi

# --- the baseline for this mode --------------------------------------------
# A number without an expectation beside it cannot be read: 1,209 watchers is normal for a
# bundler and a defect for a server. Each mode carries its own line in baselines.json.
boot_fs_event=$(jq -r '[.[] | select(.label == "boot")][0].handle_types.fs_event // 0' "$samples" 2>/dev/null || echo 0)
boot_handles=$(jq -r '[.[] | select(.label == "boot")][0].libuv_handles // 0' "$samples" 2>/dev/null || echo 0)
fs_max=$(jq -r --arg m "$mode" '.[$m].fs_event_max // 0' "$baselines")
handles_max=$(jq -r --arg m "$mode" '.[$m].libuv_handles_max // 0' "$baselines")
# The three numbers the owner asks about, each with the ceiling it is read against. A time on a
# shared runner moves with the runner, so the margin is wider (1.5x); memory is steadier (1.25x).
# The ceiling is the worst of the last three recorded rows times that margin.
ready_max=$(jq -r --arg m "$mode" '.[$m].ready_ms_max // ""' "$baselines")
idle_max=$(jq -r --arg m "$mode" '.[$m].idle_rss_kb_max // ""' "$baselines")
peak_max=$(jq -r --arg m "$mode" '.[$m].peak_rss_kb_max // ""' "$baselines")
# The verdict is decided in verdict.sh, one file, so its test does not need a runner.
. "$(cd "$(dirname "$0")" && pwd)/verdict.sh"
within_baseline=true
[ "${boot_fs_event:-0}" -le "$fs_max" ] 2>/dev/null || within_baseline=false
[ "${boot_handles:-0}" -le "$handles_max" ] 2>/dev/null || within_baseline=false
say "baseline $mode: fs_event ${boot_fs_event:-?} (max $fs_max), handles ${boot_handles:-?} (max $handles_max): $within_baseline"

# A value that was not measured, or a mode with no ceiling yet, is named and not counted: the
# development row does not measure the task's peak at all, and calling that "within" would put a
# true on a row that never looked.
# The message goes to stderr, the verdict to stdout, because the caller captures the verdict:
# measured 2026-12-15, the first row under the new ceilings recorded ready_within false while the
# log beside it said 4042 <= 6100, because say wrote to stdout and the captured value was the
# message and the word true together.
ceiling() { # measured, max, name, state
  if [ -z "$1" ] || [ -z "$2" ] || [ "$2" = "null" ]; then
    # An empty string here used to become null in the row and a skipped comparison in the
    # gate: a ceiling that is never compared is a gate that never fires.
    say "ceiling $3: not measured (${4:-unmeasured-unknown})" >&2
    printf '%s' "${4:-unmeasured-unknown}"
  elif [ "$1" -le "$2" ] 2>/dev/null; then
    say "ceiling $3: $1 <= $2" >&2
    printf 'true'
  else
    say "ceiling $3: $1 > $2" >&2
    printf 'false'
  fi
}
ready_within=$(ceiling "${ready_ms:-}" "$ready_max" ready_ms)
idle_within=$(ceiling "${idle_rss:-}" "$idle_max" idle_rss_kb)
peak_within=$(ceiling "${task_peak_rss:-}" "$peak_max" peak_rss_kb "${task_state:-unmeasured-unknown}")
if [ "$ready_within" = "false" ] || [ "$idle_within" = "false" ] || [ "$peak_within" = "false" ]; then
  within_baseline=false
fi
verdict_word=$(verdict "$within_baseline" "${task_state:-}" "${turn_status:-}")
say "baseline $mode: ready $ready_within, idle $idle_within, peak $peak_within: $within_baseline, verdict $verdict_word (turn ${turn_status:-none}, provider ${measure_provider:-none}, model ${measure_model:-none})"

# --- 5. every error, by severity --------------------------------------------
# Words alone miss the structured signals: the first run reported "none" while the
# log carried {"event":"browser_bridge_failed"} and "Some application resources
# could not close." Count both shapes, words and events, and never print "none"
# without having looked for the second.
{
  grep -oE '\b(ERROR|WARN|WARNING|FATAL|CRITICAL|error|warn|fatal)\b' "$log" 2>/dev/null |
    tr '[:lower:]' '[:upper:]' | sed 's/WARNING/WARN/;s/CRITICAL/FATAL/' | sort | uniq -c |
    awk '{printf "%s=%s ", $2, $1}'
  grep -oE '"event":"[^"]+"' "$log" 2>/dev/null |
    grep -vE "\"event\":\"($informational_events)\"" | sort | uniq -c |
    awk -F'"' '{printf "%s=%s ", $4, $1}'
  grep -icE 'could not close|failed to|unhandled|exception' "$log" 2>/dev/null |
    awk '$1>0 {printf "failed_lines=%s ", $1}'
} >"$out/errors.txt"
[ -s "$out/errors.txt" ] || echo "none" >"$out/errors.txt"
grep -iE '\b(error|fatal|unhandled|exception)\b|"event":"[^"]+"|could not close' "$log" 2>/dev/null |
  head -40 >"$out/error-lines.txt"

kill "$server" 2>/dev/null || true
wait "$server" 2>/dev/null || true

jq -n \
  --arg ready "$ready_ms" \
  --arg first "$first_message_ms" \
  --arg idle "$idle_rss" \
  --arg peakrss "$task_peak_rss" \
  --arg peakcpu "$task_peak_cpu" \
  --arg turn "$turn_status" \
  --arg reply "$reply" \
  --arg errors "$(cat "$out/errors.txt")" \
  --arg cpu "$(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2 | sed 's/^ *//')" \
  --arg cpus "$(nproc)" \
  --arg mem "$(awk '/MemTotal/{printf "%.1f", $2/1048576}' /proc/meminfo)" \
  --arg samples "$(cat "$samples" 2>/dev/null || echo '[]')" \
  --arg mode "$mode" \
  --arg fs_event "$boot_fs_event" \
  --arg handles "$boot_handles" \
  --arg fs_max "$fs_max" \
  --arg handles_max "$handles_max" \
  --arg within "$within_baseline" \
  --arg verdict "$verdict_word" \
  --arg ready_max "$ready_max" \
  --arg idle_max "$idle_max" \
  --arg peak_max "$peak_max" \
  --arg ready_within "$ready_within" \
  --arg idle_within "$idle_within" \
  --arg peak_within "$peak_within" \
  --arg task_state "$task_state" \
  --arg task_calls "$task_calls" \
  --arg provider "${measure_provider:-}" \
  --arg model "${measure_model:-}" \
  '{
    measured_on: "a GitHub Actions runner, not the owner device",
    mode: $mode,
    measurement_state: (if $task_state != "" then $task_state
      elif ($peak_within == "true" or $peak_within == "false") then "measured" else "unmeasured-unknown" end),
    provider: (if $provider == "" then null else $provider end),
    model: (if $model == "" then null else $model end),
    task_model_calls: ($task_calls | tonumber? // null),
    fs_event_at_boot: ($fs_event | tonumber? // null),
    libuv_handles_at_boot: ($handles | tonumber? // null),
    baseline: {
      fs_event_max: ($fs_max | tonumber? // null),
      libuv_handles_max: ($handles_max | tonumber? // null),
      ready_ms_max: ($ready_max | tonumber? // null),
      idle_rss_kb_max: ($idle_max | tonumber? // null),
      peak_rss_kb_max: ($peak_max | tonumber? // null),
      ready_within: (if $ready_within == "true" then true elif $ready_within == "false" then false else $ready_within end),
      idle_within: (if $idle_within == "true" then true elif $idle_within == "false" then false else $idle_within end),
      peak_within: (if $peak_within == "true" then true elif $peak_within == "false" then false else $peak_within end),
      within: ($within == "true")
    },
    runner_cpu: $cpu,
    runner_cpus: ($cpus | tonumber),
    runner_memory_gb: ($mem | tonumber),
    boot_to_ready_ms: ($ready | tonumber? // null),
    boot_to_first_message_ms: ($first | tonumber? // null),
    idle_rss_kb_after_5min: ($idle | tonumber? // null),
    task_peak_rss_kb: ($peakrss | tonumber? // null),
    task_peak_cpu_percent: ($peakcpu | tonumber? // null),
    task_turn_status: (if $turn == "" then null else $turn end),
    verdict: $verdict,
    task_reply: (if $reply == "" then null else $reply end),
    errors_by_severity: $errors,
    idle_memory_breakdown: (($samples | fromjson) | map(select(."label" == "after_5min"))[0] // null),
    memory_samples: (if $samples == "" then [] else ($samples | fromjson) end)
  }' >"$out/numbers-$mode.json"

# The record step reads numbers.json, and the production row is the product's row.
[ "$mode" = production ] && cp "$out/numbers-$mode.json" "$out/numbers.json"
cat "$out/numbers-$mode.json"
# A missing secret or a failed boot is a measurement to report, never a red run.
exit 0
