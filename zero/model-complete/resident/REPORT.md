# REPORT — zero-resident (2026-12-29 ~06:20–06:32 Cairo)

## Done

Built `~/workspace/zero-resident/` from scratch (original code,
stdlib only, synthetic data only, free only, nothing pushed,
sibling folders `zero-pipeline/ zero-sync/ zero-moe-router/
zero-screen-diff/` read-only — imported, never edited):

- `zero_resident.py` — resident loopback-only HTTP decision service
  wrapping `ZeroPipeline`: fail-closed bind (127.0.0.1/::1/localhost
  only, re-checked via `ipaddress.is_loopback` after bind), no
  egress, strict JSON boundary (256 KiB cap, content-type, no
  chunked, duplicate-key + unknown-field rejection, per-field
  type/length validation), NaN/inf/text/bool battery & complexity
  passed to the pipeline's conservative boundary handling,
  `allow_nan=False` responses, fixed-code errors with no echo,
  payload-free logging (route/status/bytes/duration only),
  `/health`, graceful SIGTERM/SIGINT shutdown. Decisions run on one
  worker thread that owns the pipeline (sqlite thread-binding +
  sequential sticky-private screen state).
- `spawn_once.py` — one-shot fresh-interpreter baseline for honest
  comparison (same validation, same pipeline).
- `bench.py` + `bench_results.json` — measurement harness/results.
- `test_zero_resident.py` — 22 tests, all passing (~2.0 s):
  non-loopback bind rejection (incl. CLI), health/counters, Arabic
  ack-first, malformed/oversized/duplicate-key/deeply-nested JSON,
  unknown fields & wrong types, frame validation, 404/405/415,
  NaN/inf/text/bool battery (shared-only, `battery_unknown`, no
  NaN in output), NaN complexity = simple, NaN consent expiry =
  sync fail-closed 0 bytes, private-only change = no vision/no
  provider, sticky-private tiles block provider + force masking
  after rect removal, no marker payload in logs (body or query),
  fixed-code errors, 24 concurrent requests all 200, SIGTERM
  graceful shutdown exit 0.

## Evidence (measured; synthetic requests; local CPython 3.12.3 on this machine — NOT phone numbers)

Two consecutive bench runs after the final fix; saved file is run B:

- Cold start (spawn → first /health 200), n=5: p50 121.5 / 121.1 ms
- Resident persistent connection, n=300: p50 0.635 / 0.757 ms,
  p95 1.337 / 1.822 ms
- Resident new connection each, n=100: p50 1.170 / 1.133 ms,
  p95 2.120 / 1.870 ms
- Spawn-per-request baseline, n=60: p50 130.3 / 138.7 ms,
  p95 163.5 / 198.2 ms (consistent with the earlier 82–162 ms)
- p50 speedup vs spawn: 205× / 183×
- Peak RSS of server child: 27.6 / 25.3 MB
  (getrusage RUSAGE_CHILDREN, incl. cold-start spawns)
- Graceful shutdown: ~114 ms, exit code 0
- Ack latency inside decide(): p50 ≈ 0.002–0.008 ms

Bugs found by measuring, fixed and re-measured: (1) pipeline sqlite
store is thread-bound — first version 500'd every decide from
handler threads; fixed with the owning worker thread. (2) HTTP/1.0
default silently closed keep-alive, so "persistent" was really
reconnect-per-request; fixed with HTTP/1.1. (3) Keep-alive then
showed p50 42 ms from Nagle + delayed ACK; fixed with TCP_NODELAY.

## Not measured / not proven

- iPhone 11 / any phone: speed, battery, thermal — not measured.
- Real model quality: no model exists here (keyword routing + fixed
  ack, per zero-pipeline README).
- Local-process threat: any local process can call the loopback
  port; no auth token yet. Required before wiring: per-install
  token or permissioned Unix socket + process supervision/restart.
- Long-run stability, memory growth over days, store persistence
  across restarts (in-memory store default) — not measured.
- Header-count/size abuse beyond body cap + 5 s socket timeout —
  partially bounded only.

## Blocked

Nothing blocked. Nothing pushed/merged/published; no money, no
accounts, no secrets, no other people's data.

## Next

1. Ansy's word to wire into Mute behind a flag: start once at
   launch, one persistent connection, ack shown immediately, act on
   trace only; add local-auth token + supervision first.
2. Port decision core to native/Rust for Mute Phone with these
   tests as shared vectors; measure on the real iPhone 11.
3. Decide store persistence (file path + consent UX) before any
   sync bytes leave the device.

## Files (size, sha256; README/REPORT excluded as self-referential)

- `zero_resident.py` — 18,535 B,
  `159ef5d147e1fbd398d3f772bffdf4c24352e15c8963d515f0a79b3626accedc`
- `test_zero_resident.py` — 12,466 B,
  `8e38278fb5f43b35be6895a92ebb1d757cad67fb568b5ac8e378daf9278d2b82`
- `bench.py` — 7,013 B,
  `2aa492030b3b3c2c384453a3b343b5c1b2027e7eaa2760fc3eaa3f4793320be2`
- `spawn_once.py` — 844 B,
  `f3305397bedf57978a5e2f202b6b408c4972f075a29d0ce5c392199441f15d5b`
- `bench_results.json` — 1,134 B,
  `f245133c2a664eb842f789c67a5eb3588480e4f523ec4e21c171521eeabcb64f`

---

# REPORT addendum — per-install local auth (2026-12-29 ~06:36–06:45 Cairo)

## Done

Edited only `~/workspace/zero-resident/` (original code, stdlib
only, synthetic data only, free only, nothing pushed; no real
token value appears in this report, logs, or bench output):

- `zero_resident.py` — per-install local auth on **every** request
  (incl. `/health` and unknown routes/verbs, checked before routing
  or body read): `X-Zero-Token` header, constant-time
  `hmac.compare_digest`, duplicate headers rejected, fixed-code
  401 `unauthorized` / 503 `auth_unavailable`, connection closed on
  auth failure so an unauthenticated body is never parsed.
  - First start generates `secrets.token_urlsafe(32)` (43 chars)
    into `<state-dir>/auth-token` atomically (0600 temp + `link()`,
    never overwrites an existing token; concurrent first start
    reuses the winner), state dir mode 0700. Default state dir
    `.zero-resident-state/` under the module dir, gitignored via
    new `.gitignore`; configurable via `make_server(state_dir=)`,
    `--state-dir`, or `ZERO_RESIDENT_STATE_DIR` (deployments should
    use a private per-user dir outside any repo).
  - Token file re-read/re-validated on every request: missing,
    unreadable, malformed, symlink, non-regular, wrong owner, or
    mode not exactly 0600 — and permissive (group/other) state
    dir — fail closed. Startup refuses before any socket/worker
    with a clear error (path/mode only); mid-run tampering yields
    503 and no decisions; a deleted token is never silently
    regenerated mid-run. `load_token()` (client side) never
    generates.
  - Rotation: `rotate_token(state_dir)` and CLI
    `--rotate-token [--state-dir DIR]`, atomic `os.replace`, old
    token invalid immediately even against a running server;
    rotation is also the remedy for a malformed/permissive token
    file (permissive state dir still refuses). CLI prints the path
    only, never the value. Loopback-only bind unchanged.
- `test_zero_resident.py` — 36 tests (22 prior, now authenticating
  via temp state dirs, + 14 auth tests), all passing in ~2.6 s:
  0600 token in 0700 state dir + reuse on second start, correct
  token accepted, no token 401 on health/decide/unknown/PUT,
  wrong token 401, duplicate header 401, rotation (function + CLI)
  invalidates old and never prints either value, permissive token
  refused at startup (AuthError + CLI clear error, no token in
  output) and mid-run (503, recovers after chmod back), missing
  token mid-run 503 and not regenerated, missing-token load and
  permissive state dir refused, malformed token refused then
  rotation remedy, token never in responses/logs, SIGTERM test now
  also proves first-start generation + 401 without token. No
  default state dir was created in the repo by tests/bench
  (verified by directory listing).
- `bench.py` / `bench_results.json` — bench now spawns with a temp
  `--state-dir`, reads the token from file, authenticates every
  request; results record header/modes/token length (43) only and
  assert the value is absent from the rendered JSON.

## Evidence (measured; synthetic requests; local CPython 3.12.3 on this machine — NOT phone numbers)

Two consecutive authenticated bench runs under higher machine load
than the ~06:30 pre-auth runs (ack-inside-decide p50 rose
0.002–0.008 → 0.041–0.043 ms, which auth does not touch; saved
file is run B):

- Cold start p50 (n=5): 131.6 / 185.2 ms (pre-auth 121.5 / 121.1)
- Resident persistent conn p50/p95 (n=300): 0.987/2.388,
  0.950/2.326 ms (pre-auth 0.635/1.337, 0.757/1.822)
- Resident new conn each p50/p95 (n=100): 1.564/2.910,
  1.442/5.212 ms
- Spawn-per-request baseline p50/p95 (n=60): 140.2/271.8,
  140.9/236.5 ms; p50 speedup 142× / 148×
- Peak RSS 26.4 / 26.3 MB; graceful shutdown ~114 ms, exit 0
- Auth check isolated in-process (n=3000, synthetic/local):
  p50 0.018 ms, p95 0.027 ms, mean 0.020 ms. Inference, labelled:
  most of the resident-p50 rise is load, not auth; no same-load
  A/B was run, so HTTP-path auth overhead is not isolated beyond
  this micro-measure.

## Not measured / honest gaps

- Unix socket with filesystem permissions: **not implemented** —
  still loopback TCP + token. Supervision/restart: **not
  implemented** — nothing restarts the service; a supervisor's
  health check must now read the token file.
- Trust boundary: any same-user process that can read the 0600
  token file can call the service; the token stops other
  users/processes without file access, it is not a sandbox.
  Windows ACL semantics for 0600/0700: not tested (POSIX modes
  assumed). Token expiry/ageing policy: none (rotation is manual).
- Phone speed/battery/thermal, real-model quality, long-run
  stability: still not measured (unchanged from above).

## Blocked

Nothing blocked. Nothing pushed/merged/published; no money, no
accounts, no other people's data; no token value printed anywhere.

## Next

1. Ansy's word to wire into Mute behind a flag with a private
   per-user `--state-dir` + supervision/restart; decide Unix
   socket vs loopback+token for Mute Phone's native port.
2. Measure on the real iPhone 11 / target laptop before quoting
   any number as a product number.

## Files after auth change (size, sha256; README/REPORT excluded as self-referential)

- `zero_resident.py` — 31,185 B,
  `5a70eedf3c5d38cfe05b92b6abaaa2bbee48da6a166d0042ae835a5e81b0ed77`
- `test_zero_resident.py` — 22,494 B,
  `4120240ee397e0e7e339d384d0d6e3616f6eece7299764e2855fc5468349d9f5`
- `bench.py` — 7,958 B,
  `e28bfa248339a26954679362f90864eb580e2fcc278a86e92149415437e93296`
- `spawn_once.py` — 844 B (unchanged),
  `f3305397bedf57978a5e2f202b6b408c4972f075a29d0ce5c392199441f15d5b`
- `bench_results.json` — 1,422 B,
  `978442fd52ecf49a2e9af05af5f03ab17483246922bd3c9d6913dd722a2a41f2`
- `.gitignore` — 171 B,
  `7a69cdfac7bf36de7d89538c534b96308fbdf35c8cbb0ceeda43b887d4406e25`
