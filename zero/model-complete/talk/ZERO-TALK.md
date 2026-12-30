# Zero talk — local Qwen wired into Mute (measured 2026-12-28)

## What runs now

- llama.cpp `llama-server` (b13709, already on this machine) serving
  **Qwen2.5-0.5B-Instruct Q4_K_M** on `127.0.0.1:18080`, 2 threads,
  ctx 2048, 1 slot. Loopback only, no account, no key, no money.
- Mute built from current source (`zero-talk/mute-zero`) on
  `127.0.0.1:18765` with `MUTE_LOCAL_MODEL_PORT=18080`, so Zero's
  routing answers chat through the local model (`lane:"local"` in
  `/api/message` replies, verified).
- Launcher for a fresh start: `zero-talk/run-zero-talk.sh`
  (starts both, Ctrl-C stops both; `MUTE_PORT`/`ZERO_MODEL` override).
- Bench: `zero-talk/bench_zero_talk.py <llama_pid> <mute_pid>`
  writes `zero-talk/bench-results.json`.

## Why not Qwen3.5-0.8B for talk

Measured first: it spent the whole 128-token budget inside a
`<think>` block and never answered (also with `/no_think` in the
system prompt over raw `/completion`), at ~0.94–1.14 tok/s under
parallel load, RSS ~950 MiB. It stays the eye/vision model.
Qwen2.5-0.5B answers directly, RSS ~525–617 MiB.

## Code changes (original, `source/src/engine/local_free.rs` only)

1. Bilingual system prompt: answer briefly, same language as user,
   context only if relevant (was Arabic-only "from context only",
   which poisoned general questions).
2. Strip the internal `[mute-graph]` card before sending: the 0.5B
   model parroted node names ("Approvals / Local model / Rust
   kernel" loop) instead of answering. Only real index hits go.
3. `temperature 0.3` + `repeat_penalty 1.2` (greedy looped and
   truncated at 128 tokens).
4. `strip_think()` guard + honest model name
   `local-free-qwen2.5-0.5b`.

## Measured numbers (real questions, this machine, 4 cores shared
with parallel agent work; load average 10.5 → 2.3 during the run,
so treat as contention-affected, not a clean-room benchmark)

Direct streaming `/completion` (same prompt shape Mute sends):

| lang | question | TTFT | wall | gen tok | gen tok/s |
|---|---|---|---|---|---|
| ar | الفرق بين الذاكرة المؤقتة والتخزين الدائم؟ | 0.441s | 2.914s | 43 | 17.39 |
| ar | كيف أرتب مهامي اليوم…؟ | 0.292s | 10.875s | 128 (truncated) | 12.10 |
| en | Difference between RAM and storage? | 0.108s | 2.619s | 29 | 11.58 |
| en | How do I plan my day…? | 1.476s | 30.800s | 93 | 3.17 |

Through Mute `/api/message` (non-streaming: time to full reply,
Zero routing + local model, `lane:"local"`, no cache):

| lang | wall | outcome/route |
|---|---|---|
| ar (RAM vs storage) | 18.076s | answered / cheap |
| ar (plan my day) | 23.095s | answered / cheap |
| en (RAM vs storage) | 5.728s | answered / cheap |
| en (plan my day) | 19.922s | answered / strong |

Earlier under heavier load (load ~8.5) direct generation was
1.3–3.3 tok/s with TTFT 3.7–6.9s, and via-Mute replies took
23–85s. Speed is dominated by how busy this shared box is.

Memory (VmRSS / VmHWM from /proc after the bench):
llama-server 538,132 KiB / 617,324 KiB (~525 / ~603 MiB);
Mute 4,940 KiB (~4.8 MiB).

## Honest limits

- This is a 0.5B model: English answers are usable and brief;
  Arabic is simple, sometimes wrong or mixed with Chinese
  characters, and one Arabic planning answer was off-topic.
  It is a real local talk lane, not a general-model replacement.
- Replies cap at 128 tokens; long answers truncate mid-sentence.
- Mute's chat API is non-streaming, so the user waits for the full
  reply (TTFT above is only visible on the direct llama lane).
- No conversation memory is sent to the model: each message is
  answered on its own plus index hits.
- Numbers above are from one shared, busy machine; on an idle
  laptop expect the better end, but that was not measured here.
