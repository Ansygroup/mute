# zero-resident — long-lived loopback decision service for Zero

Original, stdlib-only. Wraps `../zero-pipeline`'s `ZeroPipeline`
(imported, never copied or edited; sibling folders untouched).

## Why

Spawning a Python sidecar per Mute request cost ~82–162 ms
(measured earlier; re-measured here at p50 ≈ 130–139 ms) while the
routing decision itself is sub-2 ms. That spawn cost alone kills
Zero's instant-reply goal. This service keeps one pipeline alive in
one process and answers over loopback HTTP: per-request cost becomes
the decision plus a loopback round trip.

## Shape

- Every request requires the per-install local token in the
  `X-Zero-Token` header (see Auth below); no/wrong token → 401
  `{"error":"unauthorized"}`, unusable token file → 503
  `{"error":"auth_unavailable"}` (fail closed, no decisions served).
- `GET /health` → status/model/uptime/counters, no payload.
- `POST /decide` → strict JSON in, pipeline trace JSON out.
  Fields: `text`, `frame_b64`+`width`+`height` (grayscale),
  `tree_text`, `tree_reliable`, `private_rects` ([x,y,w,h] lists),
  `battery_pct`, `charging`, `thermal`, `online`, `consent`
  ({granted, scopes, expires_at}), `complexity`, `remember`.
- `POST /decide-stream` → same auth/validation, chunked NDJSON out:
  `{"type":"ack",...}` flushed the moment the pipeline stamps the
  instant ack (before Blood/vision/routing), then
  `{"type":"trace",...}`. Failure before any ack is a plain
  fixed-code 500; after the ack, a fixed-code error line. Keep-alive
  works across streamed responses.
- Bind is fail-closed: only `127.0.0.1` / `::1` / `localhost`
  accepted, anything else raises before a socket exists; the bound
  address is re-checked with `ipaddress.is_loopback`. No egress:
  the process makes no outbound connections.
- Strict boundary: 256 KiB body cap, JSON content-type required, no
  chunked bodies, duplicate keys and unknown fields rejected, strict
  per-field types/lengths. Scalar battery/complexity garbage
  (NaN/inf/bool/text) passes through to the pipeline, whose boundary
  hardening treats it conservatively (critical/simple), never
  unlimited, never a crash. Responses use `allow_nan=False`.
- No payload in logs: route name, status, byte counts, duration
  only — never body, query, headers or user text. Error bodies are
  fixed codes, never echoes.
- One dedicated worker thread owns the pipeline (its sqlite store is
  thread-bound; its screen-diff/sticky-private state is sequential),
  so decisions serialise in arrival order.
- HTTP/1.1 keep-alive + `TCP_NODELAY` (without NODELAY, Nagle +
  delayed ACK added ~40 ms per keep-alive round trip — measured).
- Graceful shutdown on SIGTERM/SIGINT, exit code 0.

## Auth (per-install local token)

Loopback alone lets any local process call the port, so every
request must carry the install's token:

- First start generates a random token (`secrets.token_urlsafe(32)`,
  43 chars) into `<state-dir>/auth-token`, atomically (temp file +
  `link()`, never overwriting an existing token), mode exactly
  `0600`, inside a state dir of mode `0700`. Default state dir is
  `.zero-resident-state/` under this module folder — gitignored
  (`.gitignore`), never commit it; deployments should pass
  `--state-dir DIR` (or `ZERO_RESIDENT_STATE_DIR`, or
  `make_server(state_dir=...)`) pointing at a private per-user
  directory outside any repo.
- The client (Mute, same user) reads it with `load_token(state_dir)`
  and sends `X-Zero-Token: <value>` on every request, `/health`
  included. Comparison is constant-time (`hmac.compare_digest`);
  duplicate token headers are rejected.
- The token file is re-read and re-validated on **every** request
  (measured p50 ≈ 0.018 ms, synthetic/local), so rotation and
  tampering take effect immediately: missing / unreadable /
  malformed / symlink / wrong-owner / mode-not-0600 token file, or
  a permissive state dir, fails closed — startup refuses with a
  clear error before any socket exists, and mid-run requests get
  503. A deleted token is **not** silently regenerated mid-run.
- Rotate: `python3 zero_resident.py --rotate-token [--state-dir DIR]`
  (or `rotate_token(state_dir)`). Atomic replace; the old token
  stops working immediately, including against a running server.
  Rotation is also the remedy for a malformed/permissive token
  file. The token value is never printed, logged, or echoed in any
  response or error; only its path is shown.

Run: `python3 zero_resident.py [--host 127.0.0.1] [--port 8765] [--state-dir DIR]`
Tests: `python3 -m unittest -v` (41 tests)

## Supervision, reload, verification (2026-12-29 ~07:45 Cairo)

`--supervised` runs the server as a child of a small supervisor
(`run_supervised`): a killed/crashed child is restarted on the same
port with the same token after bounded backoff (0.1 s → 2 s cap,
reset after 30 s of life; >10 consecutive fast failures gives up),
`SIGHUP` to the supervisor reloads (fresh child on updated
code/Blood binary, token unchanged, in-memory pipeline state
resets), `SIGTERM`/`SIGINT` forward to the child and exit 0. Use a
fixed port under supervision. `/health` now also reports `pid` and
`blood_pid` (authenticated loopback only).

`python3 verify_instinct.py` answers Instinct's four critiques with
synthetic data (`verify_instinct_results.json`, kept run
2026-12-29 ~07:42 Cairo, this machine — not phone numbers):
full turn (POST /decide incl. auth/ack/Blood/vision/routing/sync +
answer stub, persistent conn, n=1000) **p50 1.394 ms, p95
2.373 ms** (max 50.5 ms outlier on this contended machine; ack
inside decide p50 0.044 ms, Blood lane p50 0.222 ms, decide total
p50 0.554 ms — the ack still rides inside the HTTP response, so
early ack delivery needs `on_ack` + a streaming transport);
isolation 22/22 checks (secret block / Arabic ack / ask_confirm /
private frame / consent / malformed+unauthenticated / critical
battery do not leak into the next task; sticky-private provider
block and anti-thrash degradation persist by design and are named
in the trace); SIGKILL Blood child → next call already back on
`blood-resident` with a new pid (2.8 ms), SIGKILL server child →
supervisor recovery to /health **283 ms**, SIGHUP reload **222 ms**,
same token throughout; RSS after warmup → after 1,000 calls:
server 27.29 → 27.41 MB, Blood 1.86 → 1.86 MB, supervisor
25.41 MB flat (a second CPython interpreter — the price of the
restart path in this prototype).
Bench: `python3 bench.py` → `bench_results.json` (authenticates;
token value never recorded, length only)

## Measured (synthetic requests, local CPython 3.12.3, this machine — not phone numbers)

Pre-auth runs, 2026-12-29 ~06:30 Cairo (kept for comparison):
cold p50 121.5 / 121.1 ms, resident persistent p50/p95
0.635/1.337 and 0.757/1.822 ms, spawn baseline p50 130.3 / 138.7 ms,
speedup 205× / 183×, RSS 27.6 / 25.3 MB.

With per-install auth required on every request (incl. per-request
token-file revalidation), two consecutive `bench.py` runs
2026-12-29 ~06:42 Cairo, under visibly higher machine load (ack
latency inside `decide()`, which auth does not touch, rose from
p50 ≈ 0.002–0.008 ms to ≈ 0.041–0.043 ms; cold start p50
131.6 / 185.2 ms):

| measure | run A | run B (saved) |
|---|---|---|
| cold start spawn→/health p50 (n=5) | 131.6 ms | 185.2 ms |
| resident, persistent conn p50/p95 (n=300) | 0.987 / 2.388 ms | 0.950 / 2.326 ms |
| resident, new conn each p50/p95 (n=100) | 1.564 / 2.910 ms | 1.442 / 5.212 ms |
| spawn-per-request baseline p50/p95 (n=60) | 140.2 / 271.8 ms | 140.9 / 236.5 ms |
| p50 speedup vs spawn | 142× | 148× |
| peak RSS (server child) | 26.4 MB | 26.3 MB |
| graceful SIGTERM shutdown | 114 ms, exit 0 | 114 ms, exit 0 |

The auth check itself, isolated in-process (n=3000, synthetic/
local): p50 0.018 ms, p95 0.027 ms — so most of the resident-p50
rise vs the pre-auth runs is machine load, not auth; a same-load
A/B was not run, so the exact auth overhead in the HTTP path is
not isolated beyond that micro-measure.

## Early-ack streaming (2026-12-29 ~07:52 Cairo)

Weakest measured point in the verify run above: the ack was stamped
inside `decide()` at p50 0.044 ms but the user only saw it with the
full `/decide` response (full turn p50 1.394 ms). `/decide-stream`
now flushes the ack line first via the pipeline's `on_ack`.
Measured before/after interleaved A/B, same synthetic payloads,
one persistent loopback connection, n=300 per arm, client JSON
serialisation included in both arms (`bench_early_ack.py` →
`bench_early_ack_results.json`, synthetic/local — not phone numbers):

| scenario | ack seen before (`/decide`) p50/p95 | ack seen after (stream) p50/p95 | full after p50 |
|---|---|---|---|
| text + 192×384 frame | 3.351 / 4.060 ms | **2.982 / 3.662 ms** (1.12×) | 3.494 ms |
| text only | 1.183 / 1.887 ms | **0.930 / 1.559 ms** (1.27×) | 1.304 ms |

Honest reading: the synthetic gain is modest because the synthetic
decision after the ack is itself sub-millisecond and frame upload/
JSON/base64 dominates the frame arm; streaming costs ~4–10% on the
full-turn p50 (extra chunk/flush). The win grows with real
vision/model time after the ack — that part is **not measured**
(no real model/vision here). 4 new tests (ack line first then trace,
Arabic ack first, auth/405/400 on the stream route, keep-alive
reuse); 41/41 green.

## Stream cancellation (2026-12-29 ~08:06 Cairo)

Gap after early-ack: a `/decide-stream` client that disconnected
while queued behind the single worker still had its decision run,
delaying the next live client (and disconnects spammed tracebacks).
Now the handler peeks the socket every 2 ms while waiting (peek
only — pipelined keep-alive bytes mean alive, never consumed; the
fast ack path wakes immediately, no polling delay), a disconnected
client cancels its still-queued decision, the worker skips it
(counted as `skipped_cancelled` in `/health`), and reset/broken-pipe
no longer prints tracebacks. A decision already running is **not**
interrupted (no cooperative cancel inside the pipeline yet), and a
half-closed write side reads as disconnected (normal HTTP clients
do not half-close mid-response).

Measured synthetic (`bench_cancel.py` → `bench_cancel_results.json`,
15 trials: 24 stale frame clients disconnect while queued, then 1
live client; loopback CPython — not phone numbers): live ack p50
**21.323 ms → 4.897 ms** (4.4×), live full p50 21.969 → 5.607 ms;
before, all 25 decisions ran every trial; after, a median 9 of 24
stale decisions were skipped (the rest had already run before the
disconnect was seen). Early-ack bench re-run n=100 showed no
regression (stream ack p50 3.029 ms frame / 0.971 ms text, vs
2.982 / 0.930 sealed). 2 new tests (deterministic worker skip +
disconnect integration); 43/43 green.

## What this proves / does NOT prove

Proves: the spawn cost is removable — a resident loopback service
answers the same decision in well under 2 ms p95 on this machine,
with the pipeline's privacy behaviour (private-only no-vision,
sticky-private provider block, consent fail-closed) intact through
the HTTP boundary, and no payload reaching logs.

Does **not** prove: phone performance/battery (not measured on any
device); real-model quality (there is no model here — see
zero-pipeline README); safety against a same-user local process
that can read the 0600 token file (that is the trust boundary —
the token stops other users/processes without file access, it is
not a sandbox); multi-device behaviour. Still open before wiring:
a permissioned Unix socket as an alternative/addition to loopback
TCP + token. Streaming early-ack delivery now exists
(`/decide-stream`, below). Supervision/restart + SIGHUP reload now exist
(`--supervised`, above). It is **not wired into Mute or Mute
Phone**.

## Exact next wiring step

In Mute (behind a flag, after Ansy's word): start this service (or
its native/Rust equivalent) once at app launch with a private
per-user `--state-dir`, read the token via `load_token`, keep one
persistent loopback connection sending `X-Zero-Token` per request,
send the decide payload per event to `/decide-stream`, show the
`ack` line immediately, act on the `trace` line only. Consider a
Unix socket first. Measure on the real iPhone 11 / target laptop
before quoting any number as a product number.
