# zero-pipeline — one Zero decision step, three prototypes wired together

Original, stdlib-only adapter. It **imports** the three sibling prototypes
(does not copy or edit them): `../zero-screen-diff` (vision gate),
`../zero-moe-router` (shared + ≤2 specialists), `../zero-sync`
(persisted graph + consent delta sync). Nothing pushed or published.

## What it does

For each input event (user text incl. Arabic, optional screen
frame/tree/private rectangles, device profile, battery, online/offline,
sync consent) `ZeroPipeline.decide(...)` returns one ordered trace:

1. **Instant acknowledgement first** — from the always-resident shared
   core expert, before any heavy step, with its measured latency.
   Arabic input gets an Arabic acknowledgement.
2. **Vision needed or skipped + reason** — unchanged/tree-unchanged and
   private-only changes skip vision; a private-only change forces
   no-vision/no-provider, and whenever private rectangles are present a
   provider send is forbidden outright (any needed vision is local-only
   after masking).
3. **Experts selected** — shared `core` always, plus at most 2
   specialists under the device RAM budget (default iPhone 11-class,
   1400 MB), with low-battery/thermal degradation named in `degraded`.
   Offline still answers locally.
4. **Escalate to big Zero yes/no + reason** — wanted on low local
   confidence, high complexity, or degraded specialists; blocked by a
   private screen, deferred (not sent) when offline.
5. **Sync delta allowed + bytes, or blocked** — consent is fail-closed
   (no/invalid consent ⇒ 0 bytes), offline blocks before preparing.
   A prepared delta is not sent and does not advance the watermark;
   only a peer ack would commit it.

Zero is the only model name anywhere in the trace; specialist
derivatives stay internal and are never all loaded.

Run: `python3 -m unittest -v` (24 tests) ·
`python3 bench.py --out bench_results.json`

## Measured results (synthetic scenarios, this machine, 2026-12-29 ~06:08 Cairo)

Re-run against the audit-fixed siblings (zero-sync / zero-moe-router /
zero-screen-diff must-fixes applied ~06:00 Cairo). 600 invented events
(420 with frames; static/changed/private screens, Arabic + English
requests, low battery, offline, half consented) vs a naive baseline
(vision on every frame, all experts, full sync). **Synthetic, measured
locally in CPython on this machine — not phone numbers.**

- Vision calls: **60 vs 420 baseline — 360 avoided (85.7%)**
- Expert-load proxy (router's synthetic energy units incl. load cost):
  **1074.6 vs 9300 (11.6% of baseline)**; peak resident 1280 MB vs
  4480 MB load-all (synthetic planning sizes, not real weights)
- Sync bytes: **54,480 prepared vs 3,687,000 full-sync baseline**
  (full graph 6,145 B once; consented online events only, delta
  re-prepares identically until acked, so repeats are counted)
- Decision latency: **p50 1.957 ms, p95 3.425 ms**; ack p50 0.002 ms,
  ack p95 0.005 ms; wall 1.249 s for 600 events
- Escalations to big Zero: 41/600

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

Changed files (size, sha256; README itself excluded as self-referential):
- `zero_pipeline.py` — 14,670 B,
  `d047966c3ccc461628149c99a5f2501d31b576f099a2521d1453ea96830e1dc8`
- `test_zero_pipeline.py` — 17,550 B,
  `df48126f69266841c33daed03765af1202ad55b10b3b3c365c0df5f5d4c3f1c4`
- `bench_results.json` — 1,014 B,
  `2fb2dddea3a65f18ebcbdf86de90c074cb94d76a28a8895847df6fafdfcfbda8`

## What this proves / does NOT prove

Proves: the three prototypes compose into one ordered, privacy-first
decision step with the required degradations, and the decision itself
is cheap on this machine for synthetic inputs.

Does **not** prove: anything about a real model (there is none here —
routing evidence is a small keyword table + graph tags, the ack is a
fixed string, no answer is generated); Arabic quality; real screen
capture, accessibility trees, or private-rectangle detection (caller
supplies them); device speed, battery, or thermal behaviour on an
iPhone 11; sync transport/signing/auth/encryption (payloads only, never sent —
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
the three modules to the Rust/native core with these tests as shared
vectors; measure on the real iPhone 11 before quoting any number.
