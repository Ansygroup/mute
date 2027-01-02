# Zero — one current tree

First clean Zero batch on fresh `main`. Original implementation only;
outside projects were ideas, no code or skills copied.

## What is here

- `measure_gate.py` — measurement/replay gate for one real hot function
  (context-pack dedupe): recorded, edge, and held-out equivalence, an
  A/A noise control, p50/p95, activation only when identical and faster.
- `memory.py` — memory slice: spreading activation, bitemporal facts
  (valid time and recorded time), an isolated branch that can never
  lock or overwrite main, source/confidence/privacy on every fact, real
  forget, sharing and training off by default.
- `guard.rs` — Rust guard contract: branch merge and candidate
  activation decisions, secret facts never share.
- `test_zero.py` — held-out Arabic, dialect, and English tests with
  explicit denominators, plus blank and noise controls.
- `measure.py` and `results.json` — local synthetic measurement of our
  own new modules only.
- `harness.py` — original recursive harness: eight versioned components,
  invariant/domain Propose-Probe-Compose, behavioral contrast, Flywheel
  experiment review, improvement lessons, Blood routing, heartbeat tick.
- `harness_guard.rs` — Rust guard contract for harness activation.
- `HARNESS.md`, `test_harness.py`, `measure_harness.py`,
  `harness_results.json` — design, held-out tests, local measurement.
- `senses.py` — six-sense frame (ear/eye/tongue/touch/context/memory,
  no nose), Blood decision, eye layers, ear/tongue/touch gates.
- `SENSES.md` and `test_senses.py` — design and held-out tests.

## Honest limits

- No trained Zero weights. Generation is still unproven.
- No iPhone 11, Windows, Android, RAM, or battery claim.
- Blood decides and Rust guards in the target architecture; this batch
  is the measured contract slice, not the finished model or app.
- Next: wire TinyASR ear and accessibility/OCR eye, then measure on a
  real device.
