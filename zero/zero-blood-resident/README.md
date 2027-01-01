# zero-blood-resident — resident Blood core process (piece 1/7)

Ansy's legendary bar: instant first reply, global all languages, all
formats in/out, realtime voice/eye/screen, small+big derivatives, learns
on device with consent, light/fast measured, honest limits. This piece is
only the **resident core lane**: the Blood decision process stays warm
instead of spawning per decision. Original code (modified copy of our own
`zero-blood-core` lane); no upstream Blood code/assets/text copied — only
its documented std API names. Blood 0.0.25 pinned, MIT licence (checked in
the pinned toolchain). Community/ecosystem material: idea-only.

## What it is

- `main.blood` — resident JSON-Lines loop (`std.io.StdinLineReader`
  bounded 65,536 B/line + `StdoutWriter` flush per line). **Only
  `std.sys.Stdio` declared** — no file/network/clock/env/process.
  - In: `{"v":1,"id":"x","text":"...","device":"phone|laptop|unknown",
    "modality":"text|voice|image|video|screen|file|audio",
    "kind":"decide|ping|shutdown"}` — `modality`/`kind` optional with
    defaults, so v1 one-shot clients keep working unchanged.
  - Out (one flushed line per request): v1 decision plus `seq`
    (monotonic per process), `ack_key` (language-agnostic instant-first-
    reply key, e.g. `ack.code`, `ack.confirm_first`,
    `ack.blocked_secret`; UI localizes it before any big-model/network
    work), `modality`, `engine:"blood-resident"`.
  - Modality is metadata evidence only (image/video→media, screen→phone,
    file→data; voice transcript decides). No media bytes enter Blood.
  - Bad JSON line → `{"error":"bad_request","seq":N}` line, process keeps
    serving. Blank line → silent. Oversize line → process exits cleanly;
    shell falls back for that request and restarts it. `shutdown` →
    reply, exit 0. EOF → exit 0.
- `zero_blood_resident` — compiled binary, 306,992 B (old one-shot core:
  287,920 B; +19,072 B for the resident loop/modality/ack). Ship this,
  never the 258 MB toolchain.
- `resident_shell.py` — safety shell/supervisor (stdlib only, original):
  validates in/out, **vetoes secret/danger above Blood** (Blood can raise
  danger, never clear it), 100 ms per-decision timeout, restart with
  budget (5 restarts/60 s, then fallback-only), original Python fallback
  of the same contract, empty environment for the resident, thread-safe
  serialized calls, stats. Library (`ResidentBlood`) + `--serve`
  JSON-Lines mode for any language. No secrets/accounts/TLS/crypto/
  payment/publishing through Blood, ever.
- `cases.json` — 88 synthetic author-made cases, 15 languages
  (ar/en 18 each; es/fr/de/zh/ja/hi/ur/ru/pt/it/tr/ko/id 4 each).
- `bench.py` / `bench.json` — measurements below, denominators stated.

## Measured (synthetic, this shared machine, 2026-12-29; final run in bench.json)

| | n | p50 | p95 | p99 |
|---|---|---|---|---|
| Warm resident via shell (validate+veto) | 2000 | **0.077 ms** | **0.148 ms** | 0.275 ms |
| Spawn-per-decision, same binary | 200 | 1.351 ms | 3.168 ms | — |
| Spawn-per-decision, old core binary | 200 | 1.328 ms | 2.548 ms | — |
| Python fallback in-process | 2000 | 0.025 ms | 0.045 ms | 0.095 ms |
| Cold start → first ping | 20 | 1.125 ms | 2.280 ms | — |

- Warm p50 is ~17× faster than spawn-per-decision; across 4 bench runs
  warm p50 stayed 0.070–0.077 ms and p95 0.148–0.176 ms (stable), while
  throughput/max swung with machine load (sequential 4,252–9,641/s,
  raw pipelined 13,435–50,505/s, max spikes ~30–60 ms). Quote p50/p95,
  not throughput, until measured on a quiet device.
- Raw pipelined: 5,000 lines in/out, seq exactly 1..5000, 26,252/s final
  run. Sequential shell throughput 8,687/s final run.
- Correctness: resident **88/88**, fallback **88/88** derivative routing
  on the synthetic cases. Samples only — keyword evidence, not
  understanding, not proof of all languages.
- Restart/fallback, all proven in bench: kill → next decision
  `blood-resident`, new pid, restarts=1; sleeping fake → fallback in
  ~102 ms at 100 ms timeout; garbage output → fallback; wrong-id →
  fallback; missing binary → fallback; crash loop ×10 → all fallback,
  restarts capped at 5, budget_exhausted=4, 0.24 s total; lying Blood
  (answer/danger 0) → shell vetoes delete→ask_confirm, password→block;
  bad line then good line same process (seq 1 error, seq 2 ok);
  oversize 70,000 B line → clean exit, no stdout; concurrency
  8 threads × 125 = 1,000, 0 id errors (serialized by design).
- Blood: `check` ok, `lint` 0 findings, `test` 1/1, release build ok.
- Honest comparison: in-process Python fallback (0.025 ms p50) still
  beats the resident pipe (0.077 ms). The resident's value is not raw
  speed over in-process code — it is a native, service-isolated lane
  (compiler-enforced Stdio-only) that can grow real Blood logic without
  touching the host, at ~17× less than spawning, with an instant ack
  either way. If a host can embed the same logic natively (Rust), that
  remains a legitimate rival; keep both measured.

## Critique vs the legendary bar

- **Instant first reply: met for routing.** Warm decision+ack_key in
  ~0.08 ms p50; cold ~1.1 ms p50 once at startup. But ack_key is only a
  key — localized ack text/voice and the "reply while big Zero thinks"
  UX are other pieces, not proven here.
- **Global: sampled, not proven.** 15 languages × keyword stems.
  Real global needs language ID + embeddings/learned routing and
  held-out native-speaker corpora; keyword lists will miss dialects,
  Arabizi, code-switching, and unseen scripts (e.g. Thai, Bengali,
  Swahili today route to core/escalate_big — safe, not smart).
- **All formats / realtime voice-eye-screen: metadata only.** Modality
  boosts routing; there is no audio/vision/screen capture, streaming,
  barge-in, or partial-transcript path in this piece. The line protocol
  is request/response — streaming partials need a v2 frame type.
- **Small+big derivatives: routing only.** Derivative names + escalate_big
  exist; no specialist models, no big-Zero link, no consent-gated
  on-device learning in this piece. Resident state is just `seq` —
  deliberately stateless decisions (restart-safe), so learning must live
  in the shell/host with consent, never silently in Blood.
- **Light/fast: yes, measured above.** 307 KB binary, sub-0.1 ms warm
  p50. RSS/battery on phone unmeasured; Windows/macOS/ARM unproven;
  Blood is pre-alpha with breaking churn — pin 0.0.25, upgrade only via
  rewrite + full test + diff review.
- **Safety: shell above Blood holds** (veto, timeout, budget, fallback,
  empty env). Residual risks: serialized lock caps concurrency at one
  in-flight decision (pool residents if measured need appears); 100 ms
  timeout is generous for desktop, must be re-measured on device;
  `shutdown` kind must never be exposed beyond the owning pipe.

## Plug-in path (not applied; sibling folders untouched)

- **Zero pipeline:** keep one `ResidentBlood` for the process lifetime;
  call `decide()` as additive hint (derivative/danger/privacy/action/
  ack_key) before moe routing; moe/safety keep final say. Emit the
  localized ack from `ack_key` immediately, then stream big-Zero output.
- **Mute (laptop):** Rust host spawns `zero_blood_resident` once at
  startup (or `--serve` shell during transition), same JSON-Lines
  contract, 100 ms timeout, veto + Rust fallback, restart budget.
  Register as the routing skill; chat path consults it before generation.
- **Mute Phone:** ship the 307 KB binary beside the app (per-ABI builds
  still needed/proven), start resident with the app, ping-warm it,
  modality from mic/camera/screen/file intents, ack_key → instant
  on-screen/voice ack. Measure RSS/battery/thermal on device before
  hot-path reliance; fallback keeps it working if the binary is absent.

## Rebuild

Pinned toolchain from the trial folder; HOME/db confined outside the
checkout (Blood refuses cache inside it):

```sh
cd ~/workspace/zero-blood-resident
HOME=/tmp/zero-blood-resident-home BLOOD_DB=/tmp/zero-blood-resident-home/db \
  ~/workspace/blood-trial-2026-12-29/toolchain2/bin/blood check
HOME=/tmp/zero-blood-resident-home BLOOD_DB=/tmp/zero-blood-resident-home/db \
  ~/workspace/blood-trial-2026-12-29/toolchain2/bin/blood test
HOME=/tmp/zero-blood-resident-home BLOOD_DB=/tmp/zero-blood-resident-home/db \
  ~/workspace/blood-trial-2026-12-29/toolchain2/bin/blood build --release -o zero_blood_resident
python3 bench.py
```
