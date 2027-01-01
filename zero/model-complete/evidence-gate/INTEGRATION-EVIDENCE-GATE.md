# Slice 4 — Evidence-loop gate in batch gate (2026-12-29 19:51 Cairo)

Wired `zero_evidence_loop.py` (Loop: read/map/ask/test/judge) into the
batch-gate prototype (`zero_batch_gate.py`: check_card/advance) via new
glue `zero_evidence_gate.py` (stdlib only, originals unmodified, no
network/secrets/push/merge/publish).

## Rule enforced
- A claim is **untested until measured**: asserted + untested blocks
  advancing to review and ready_for_card; verdict never reads supported.
- Measured true -> supported, batch may proceed.
- Measured false -> **refuted, recorded in ledger as rejected-recorded,
  never hidden/deleted**; asserted + refuted blocks; once un-asserted
  the batch may proceed and the rejected record stays in the ledger.
- supports/contradicts edges preserved; open questions = claims with
  no supporting edge, named in check() output.
- Batch gate still enforced through the wrapper (no-red etc. blocked).
- ready_for_card still != pushed; Ansy card/word still required.

## Measured (synthetic, author-made, this VM)
14/14 cases pass: untested blocks review + stage unchanged, supported
passes review+ready, refuted asserted blocks, refuted kept as
rejected-recorded, rejected-recorded un-asserted passes with record
kept, contradiction edge preserved, open questions named, batch gate
no-red still blocked, no-claims passes. 0.0026 ms per evidence gate
(1000 runs). bench.json beside the module.

## Limits, honest
- Synthetic author-made cases only; no real claims, experiments, or
  held-out independently authored cards yet. Boolean measure() trusts
  the caller: it records a result, it does not run/verify an experiment.
- Prototype only: not enforced in hub writes, Mute chat, or PR flow.
  Next: require EvidenceGate.check() on every batch summary before a
  push card is requested; persist ledger with the batch; measure with
  real held-out claims before any product claim is called supported.
