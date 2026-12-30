# zero-pipeline — one Zero decision step, prototypes wired together

Original, stdlib-only adapter. It **imports** the sibling prototypes
(does not copy or edit them): `../zero-screen-diff` (vision gate),
`../zero-moe-router` (shared + ≤2 specialists), `../zero-sync`
(persisted graph + consent delta sync), `../zero-arabic-router`
(Arabic normalisation + Gulf/Egyptian/MSA/Arabizi routing hint + Gulf
instant ack), and `../zero-blood-resident` (resident Blood decision
process — **global**, all languages/scripts; Arabic is one strength,
not the identity — behind its Python safety shell/supervisor: one
warm process per pipeline, no spawn-per-decision). Nothing pushed or
published.

## What it does

For each input event (user text incl. Arabic, optional screen
frame/tree/private rectangles, device profile, battery, online/offline,
sync consent) `ZeroPipeline.decide(...)` returns one ordered trace:

1. **Instant acknowledgement first** — from the always-resident shared
   core expert, before any heavy step, with its measured latency.
   Arabic/Arabizi input gets the Arabic router's Gulf acknowledgement
   (its route call is inside this step, so `ack_latency_ms` includes
   it); every other language keeps the English acknowledgement
   (interface language). The Blood lane is consulted only **after**
   the ack is stamped, so ack-first and ack latency are unchanged;
   its time is reported as `blood_core.took_ms`.
2. **Vision needed or skipped + reason** — unchanged/tree-unchanged and
   private-only changes skip vision; a private-only change forces
   no-vision/no-provider, and whenever private rectangles are present a
   provider send is forbidden outright (any needed vision is local-only
   after masking).
3. **Experts selected** — shared `core` always, plus at most 2
   specialists under the device RAM budget (default iPhone 11-class,
   1400 MB), with low-battery/thermal degradation named in `degraded`.
   Keyword/graph evidence plus add/raise-only Arabic and Blood hints
   feed the moe router, which still has the final say. Offline still
   answers locally.
4. **Escalate to big Zero yes/no + reason** — wanted on low local
   confidence, high complexity, degraded specialists, or an
   Arabic/Blood escalation hint; blocked by a private/sticky-private
   screen or a Blood safety block/privacy hint, held for user
   confirmation on Blood `ask_confirm`, deferred (not sent) offline.
5. **Sync delta allowed + bytes, or blocked** — consent is fail-closed
   (no/invalid consent ⇒ 0 bytes), offline and Blood secret-block
   stop preparation before anything is prepared. A prepared delta is
   not sent and does not advance the watermark; only a peer ack
   would commit it.

The trace also carries `blood_core` (applied/derivative/intent/
danger/privacy/action/confidence/engine/`ack_key`/`seq`/`modality`/
took_ms, never normalised user text) and `safety` (needs_confirmation / provider, escalation
and sync blocked flags + reason).

Zero is the only model name anywhere in the trace; specialist
derivatives stay internal and are never all loaded.

`decide(..., on_ack=cb)` fires `cb(ack)` immediately after step 1,
before Blood/vision/routing, so a caller can show the instant ack
while deciding (a raising callback is flagged, never fatal).
`reload_blood(binary=None)` reloads the resident Blood lane in
place for updates — graph/screen state kept, `blood_core.epoch`
increments and `seq` restarts at 1, so ordering keys on
`(epoch, seq)`. Both verified in `../zero-resident/verify_instinct.py`.

Run: `python3 -m unittest -v` (61 tests) ·
`python3 bench.py --out bench_results.json` ·
`python3 bench_multilingual.py --out bench_multilingual.json`

## Measured results (synthetic scenarios, this machine, 2026-12-29 ~07:15 Cairo, after resident Blood integration)

Same 600 invented events as the Arabic-integration run (420 with
frames; static/changed/private screens, Arabic + English requests,
low battery, offline, half consented) vs a naive baseline (vision on
every frame, all experts, full sync), now with the Blood lane
consulted on every event. **Synthetic, measured locally in CPython on
this machine — not phone numbers, not Windows numbers.**

- Vision calls: **60 vs 420 baseline — 360 avoided (85.7%)** (unchanged)
- Expert-load proxy (router's synthetic energy units incl. load cost):
  **1074.6 vs 9300 (11.6% of baseline)**; peak resident 1280 MB vs
  4480 MB load-all (synthetic planning sizes, not real weights)
- Sync bytes: **36,320 prepared vs 3,687,000 full-sync baseline**
  (full graph 6,145 B once; down from 54,480 pre-Blood because the
  100 password-text events are now safety-blocked and prepare no
  delta at all; repeats still counted until acked)
- Blood lane: applied **600/600** (`blood-resident`, one warm process,
  0 restarts/fallbacks), safety-block events 100,
  needs-confirmation 0 on this mix; `blood_core.took_ms` **p50
  0.234 ms, p95 0.401 ms** in the kept run (was p50 1.568 ms, p95
  3.801 ms spawn-per-decision in the previous kept run).
- Decision latency: **p50 2.202 ms, p95 3.532 ms** (was p50 3.735 ms,
  p95 7.171 ms); ack p50 **0.033 ms**, ack p95 0.261 ms (ack
  unchanged by Blood — consulted after the ack stamp). Wall 1.301 s
  for 600 events (was 2.646 s). Vision diffing now dominates the
  remaining decision time on frame events. Variance on this
  contended shared machine is large — order-of-magnitude, not precise.
- Same synthetic multilingual bench before/after
  (`bench_multilingual.py`: 88 author-made cases, 15 languages,
  warmup pass excluded, 880 counted decisions, local CPython):
  blood lane p50 **1.563 → 0.130 ms**, p95 **3.127 → 0.233 ms**;
  decision p50 **1.855 → 0.280 ms**, p95 **3.515 → 0.549 ms**;
  correct derivative **700/880 → 880/880** (resident lane's wider
  keyword/modality coverage vs the old core on its own cases —
  samples only, not proof of understanding); wall 1.963 → 0.292 s.
  Before numbers were measured immediately before the change with
  the identical bench/cases and are kept in
  `bench_multilingual.json`.
- Escalations to big Zero: 42/600 (41 pre-Blood on this mix); Arabic
  hint applied on 100/600 events, 0 fail-safe errors

## Resident Blood integration (2026-12-29 ~07:15 Cairo)

Replaces spawn-per-decision (`zero-blood-core`) with one warm resident
process from `../zero-blood-resident` (imported, never copied/edited;
306,992 B binary stays there). Semantics preserved exactly:

- **Lifecycle:** supervisor object created with the pipeline, process
  spawned lazily on the first decision (after the ack), reused for
  the pipeline's lifetime (`blood_pid` stable, `seq` monotonic),
  `close()` idempotent and bounded (shutdown → reap, pipes closed;
  no zombie, no hang, fd-stable over spawn-die cycles in tests).
  `blood_stats()` exposes decisions/blood/fallback/timeouts/restarts.
- **Safety above Blood, add/raise-only:** the resident shell vetoes
  secret/danger over Blood output; the pipeline then strictly
  validates the hint (incl. `ack_key` pattern and `seq`) and applies
  it only as added/raised score + tightened safety, as before.
  `decide(modality=...)` passes metadata evidence only (default
  `text`; invalid → `text`); a frame alone does not change modality.
- **Exact fallback:** missing binary, garbage line, timeout
  (100 ms default, `blood_timeout_s` bounded 5 ms–2 s, invalid →
  100 ms + warning), or a resident dying mid-stream ⇒ that event runs
  the exact pre-Blood pipeline (`engine: "fallback"`, decision fields
  byte-identical to `blood_hint_fn=False` with the same history);
  the supervisor restarts the resident within its budget
  (5/60 s, then fallback-only) for the next event. A kill racing a
  request is the same one-event fallback, then restart.
- **Limits:** keyword routing samples, not understanding; ack_key is
  a localization key, not yet the spoken/shown ack; serialized
  one-in-flight resident; RSS/battery/phone/Windows unmeasured;
  Blood pinned pre-alpha in the sibling. In-process Python fallback
  remains faster per call — the resident's value is the isolated
  native lane, now without spawn cost.
- Tests: 59/59 (8 new `ResidentLifecycleTest`: dies mid-stream,
  garbage, timeout, external kill, close/no-zombie, missing-binary
  budget, modality, invalid timeout; multilingual test now runs all
  88 resident cases through one warm resident).

## Blood core integration (2026-12-29 ~06:58 Cairo, superseded above)

Applied from `../zero-blood-core/PATCH-zero-pipeline.md`, with the
parent task's stricter fallback rule. `blood_adapter` is imported via
`sys.path` like the other siblings, never copied or edited; the
287,920 B `zero_blood_core` binary stays in `zero-blood-core/`
(Linux x86-64 ELF as built there; never the 258 MB toolchain).

- **Global gate:** consulted for every non-empty text, any language
  or script — unlike the Arabic router, which stays an Arabic/
  Arabizi strength. Interface/ack language is unchanged (English,
  Gulf Arabic ack only via the Arabic router). Consulted **after**
  the instant ack is stamped and before vision/routing, so ack-first
  holds and its safety gate can tighten provider decisions.
- **Hint merge:** at most one derivative score, add/raise only, never
  lowers keyword/graph/Arabic evidence. The moe router still
  decides, so ≤2 specialists and RAM/battery/thermal budgets cannot
  be bypassed (low battery with a Spanish security hint still loads
  shared only; NaN battery likewise).
- **Safety gate (raise-only, derived in Python above Blood):**
  `block` (secret-shaped) ⇒ no provider send, no escalation, no sync
  preparation, text not remembered, `safety.reason =
  remove_secret_before_continuing` (block supersedes confirmation);
  `ask_confirm` or danger ≥ 2 ⇒ `needs_confirmation`, escalation
  held/deferred until the user confirms; privacy ≥ 2 ⇒ no provider,
  no escalation; `escalate_big` may only raise escalation want. A
  benign Blood hint clears nothing: private/sticky-private tiles,
  offline deferral, budgets and Arabic escalation all survive it.
- **Fail-safe / exact pre-Blood behaviour:** only a strictly
  validated hint with `engine == "blood"` is applied (known
  derivative/intent/action, danger/privacy ints 0–3, confidence
  finite 0–1, scores exactly `{derivative: confidence}` or `{}`).
  The Python safety shell already vetoes secret/danger words and
  discards invalid Blood output internally; at this layer a
  shell-fallback result (binary missing, garbage output, non-zero
  exit, 2 s timeout — all tested end to end), an adapter exception,
  or a malformed hint is **not applied**, and every decision field
  (ack/vision/experts/escalation/sync/safety) is identical to a
  pipeline built with `blood_hint_fn=False`, flagged in `blood_core`
  (plus `experts.input_warnings` for errors/malformed hints).
  Stated trade-off: with no Blood binary there is also no Blood
  block/ask_confirm — behaviour is the old pipeline's, no better
  and no worse. Whether the shell's Python fallback should itself
  apply its safety veto in that case is an open product decision,
  not taken here. Normalised user text is never carried into the
  trace (marker-tested), and private-tile traces stay
  indistinguishable across different private contents.
- Injection for tests/callers: `blood_hint_fn=False` disables the
  lane, a callable injects a hint source, `blood_binary=...` points
  the sibling adapter at another binary path.

14 new tests (`BloodIntegrationTest`): all 68 synthetic cases from
`zero-blood-core/cases.json` through `decide()` (ar/en/es/fr/de/zh/
ja/hi/ur/ru — derivative matches expectation, ≤2 specialists, budget
held, ack first), Spanish/Chinese/Russian specialist loading,
missing-binary exact pre-Blood behaviour across 6 texts,
garbage/exit-1/timeout binaries, 14 malformed hints + raising hint
fail-safe flagged with exact old behaviour and no text leak,
secret-block (provider/escalation/sync/remember all off),
multilingual ask_confirm, privacy block, private/sticky-private
non-leak under Blood escalation, budget caps, raise-only vs existing
scores/offline/Arabic escalation, Blood escalation raise, combined
Arabic+Blood, ack-first/empty text. Arabic-integration tests now
disable Blood to isolate that adapter. Total **51/51** (3.17 s,
synthetic, this machine; includes one real 2 s shell-timeout test).

Honest gaps: Blood routing is keyword evidence, not understanding,
and confidence is hand-set; the 68 cases are author-made samples in
10 languages, not proof of all languages; spawn-per-decision costs
~1.5 ms p50 locally and needs a sidecar + device measurement before
hot-path use; Blood is pre-alpha (0.0.25 pinned) and the binary is
proven only as Linux x86-64 on this machine — **no device, no
Windows, no iPhone proof**; not wired into Mute or Mute Phone.

## Arabic router integration (2026-12-29 ~06:40 Cairo)

Additive adapter inside `decide()`; `zero-arabic-router` is imported
via `sys.path` like the other siblings, never copied or edited, and
`zero-resident` is untouched by this change (it wraps the pipeline, so
it inherits the trace's new `arabic` block unchanged).

- **Gate:** the Arabic router is consulted only for Arabic-script
  text, or Latin text its own `dialect_hint` calls Arabizi. Plain
  English never reaches `route()`, so English ack/scores/escalation/
  sync are identical to the pre-integration pipeline (proven by
  comparing against a pipeline built with `arabic_router=False`).
- **Ack:** Arabic/Arabizi gets the router's Gulf instant ack
  (`ack.source = "arabic_router_gulf_ack"`, dialect in the trace),
  still step 1 of 5.
- **Hint merge:** primary/secondary only, mapped onto the 0..1 score
  scale (primary = router confidence, secondary scaled by evidence
  share), add/raise only — never lowers existing keyword/graph
  evidence. The moe router still decides, so the ≤2-specialist, RAM,
  battery and thermal budgets cannot be bypassed (low battery with an
  Arabic phone hint still loads shared only).
- **Escalation:** the hint may only raise `want` (weak/ambiguous
  Arabic escalates instead of being answered locally just because the
  hint added a score); it never clears an existing escalation, and
  private-screen block / offline defer still win over it. Vision,
  provider and sync-consent rules are untouched.
- **Fail-safe:** import failure, a router exception, or a malformed
  hint (unknown derivative, NaN confidence, empty ack, …) falls back
  to the exact pre-integration behaviour, flagged in `arabic.error`
  and `experts.input_warnings` — never silent, never a crash. The
  trace never echoes normalised user text or matched keywords.
- Example the old pipeline missed: «أبغى أشوف إشعارات الجوال وبطارية
  الهاتف» scored `{}` in `classify_text`; with the hint it routes to
  `phone` (merged score 0.804, synthetic) with a Gulf ack.

13 new tests (`ArabicIntegrationTest`): Gulf/Egyptian/Arabizi (digit
and digitless)/mixed routing + Gulf ack, raise-only merge, English
unchanged vs disabled adapter (incl. English text the Arabic router
would call ambiguous), escalation hint raises + offline defers,
private screen wins over hint+escalation, budget caps (≤2 specialists,
low battery, tight RAM), broken/garbage router fail-safe flagged with
exact old behaviour, disabled adapter, Arabic sync consent unchanged.
37/37 at that point; 51/51 total after the Blood integration above.

Honest gaps: Arabic quality is still the keyword router's synthetic
consistency, not real-user Arabic (see its REPORT.md); digitless
Arabizi outside the router's known-word list reads as English and gets
no hint; the ack step now includes the route call for Arabic
(~0.2 ms p50 synthetic local CPython, not a phone number); Egyptian/
MSA users get a Gulf ack by design — dialect-matched acks are a
product decision not taken here.

## Audit regression tests (24/24, 2026-12-29 ~06:08 Cairo)

12 original + 12 pipeline-boundary regressions proving the
2026-12-29 audit bugs cannot re-enter through `decide()`/construction:
NaN/inf/bool/text battery reads as critical (shared expert only,
resident = shared size, no vision on unchanged screen); invalid RAM
budget (NaN/inf/bool/text/≤0/below-shared) falls back to the bounded
1400 MB device profile, never unlimited; NaN/inf/bool/text consent
expiry never allows sync (0 bytes, valid consent still works after);
private-only content never triggers vision, never allows a provider,
and leaves no digest in the trace (two different private contents
produce identical vision/escalation/sync and identical public-only
frame digest); sticky formerly-private tiles block provider and force
masking after the private rectangle is removed; a stale tree hash
after a no-tree gap does not skip vision; expert thrash over 240
alternating game/media/code events is bounded (loads ≤60 vs ~240
naive, resident ≤1400 MB, ≤2 specialists, anti-thrash degradation
named); instant ack is always step 1 of 5 with non-decreasing
timestamps, including invalid-input events; escalation on low
confidence downloads/loads/prefetches nothing and prepares 0 sync
bytes; consent fail-closed is exactly 0 bytes for garbage/revoked/
empty-scope consent and does not poison later valid consent; invalid
complexity (NaN/inf/bool/text) is treated as simple and never
escalates on garbage; unknown thermal degrades instead of crashing.

Pipeline fixes made for these tests (original code, this folder only):
boundary sanitisation of battery/complexity/thermal, bounded RAM-budget
fallback, sticky-private provider/masking block, and
`battery_unknown`/`input_warnings` surfaced in the trace.

Changed files in the Blood integration (size, sha256; README itself
excluded as self-referential):
- `zero_pipeline.py` — 39,991 B,
  `3387a6d58d52b0e54382b3e8a35cf82a1c6b07d6a5c5dfb1aef988c617fc8817`
- `test_zero_pipeline.py` — 48,273 B,
  `c1ccc5eb7dd7f5bf1d9b5297fef8baf5d6af1924a358a633a9207eaf728b10c1`
- `bench.py` — 7,458 B,
  `25f758c44fe657107e8106658897f2ee2d10295e3c0711ea7667e383bc8c07bf`
- `bench_results.json` — 1,624 B,
  `1789948e91d34e5fdaf33876d42814d797d5b2600644723096f9435a3f666668`

## What this proves / does NOT prove

Proves: the prototypes compose into one ordered, privacy-first
decision step with the required degradations; the global Blood lane
adds multilingual routing evidence and a raise-only safety gate
without weakening private/budget/escalation rules, and its absence
or failure returns the exact pre-Blood decision; the decision itself
is cheap on this machine for synthetic inputs.

Does **not** prove: anything about a real model (there is none here —
routing evidence is keyword tables + graph tags + the Blood keyword
lane, the ack is a fixed string, no answer is generated); Arabic or
any other language's real-user quality (68 author-made cases in 10
languages are samples, not coverage of all languages); Blood beyond
pre-alpha 0.0.25 pinned, or on any platform but this machine's Linux
x86-64 — **no device, no Windows, no iPhone proof**; real screen
capture, accessibility trees, or private-rectangle detection (caller
supplies them); device speed, battery, or thermal behaviour;
sync transport/signing/auth/encryption (payloads only, never sent —
no transport and no signing exist here).
It is **not wired into Mute or Mute Phone**.

## Exact next wiring step

In Mute Phone (behind a flag, after Ansy's word): call the equivalent
of `decide()` from the native event loop — accessibility-tree snapshot
+ downscaled grayscale frame + secure-field rectangles in, trace out —
then act on the trace only: show `ack` immediately, run local vision
only if `vision.needed` (masking first if `must_mask_private`, never
sending to a provider when `provider_allowed` is false), load only
`experts.specialists`, escalate only if `escalation` says so, and hand
`sync` bytes to a signed transport only after consent UX exists. Port
the four modules to the Rust/native core with these tests as shared
vectors; measure on the real iPhone 11 before quoting any number.
