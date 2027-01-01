# Zero speed slice B — resident Blood pipeline patch test

2026-12-29 ~09:21 Cairo task. Synthetic only, shared VM, no
secrets/accounts/money/publishing/push. Originals untouched; everything
below ran in this self-contained copy (`diff -rq` vs the seven original
folders: identical, `__pycache__` excluded).

## Patch status: already applied, resident form supersedes the PATCH doc

`zero-blood-core/PATCH-zero-pipeline.md` described a spawn-per-decision
adapter (`blood_hint`) as patch-ready/not applied. The current
`zero-pipeline/zero_pipeline.py` (47,714 B) already contains the stronger
resident version of that patch, so no new edit was needed or made:

- `"zero-blood-resident"` in the sibling path tuple; fail-safe import of
  `ResidentBlood` (import spawns nothing; resident starts lazily on the
  first decision, after the instant ack is stamped).
- Consulted for every non-empty text (global, not Arabic-only), additive
  raise-only score merge before moe routing; moe still caps ≤2
  specialists and budgets. Only validated `engine == "blood-resident"`
  hints apply; shell fallback / error / malformed hint = exact pre-Blood
  behaviour, flagged in `blood_core`.
- Safety gate above Blood: `block` forbids provider/escalation/sync/
  remember; `ask_confirm` or danger ≥2 requires confirmation and holds
  escalation; privacy ≥2 blocks provider/escalation. Blood can raise,
  never clear. 100 ms bounded timeout, restart budget, `close()` reaps,
  `reload_blood()` epoch for updates.
- The PATCH doc's 5 proposed tests exist in `test_zero_pipeline.py`
  (multilingual applied, missing binary, password block, pay/delete
  confirm, scores ≤1 / ≤2 specialists) plus lifecycle tests.

## Tests (this copy, real runs)

- Full pipeline suite: **61/61 OK** in 6.39 s
  (`python3 -m unittest test_zero_pipeline`).
- New synthetic integration checks in `bench_resident_vs_spawn.py`:
  **16/16** in each of 3 runs — es/zh/ru/security hints applied via
  resident, one constant pid, monotonic seq, scores ≤1, ≤2 specialists,
  password → block (no provider/escalation/sync), pay/delete →
  ask_confirm, ack first step, missing binary → flagged fallback in
  <1 s, spawn adapter still works standalone.

## Measured latency (3 runs, sequential, synthetic texts)

Lane only (validate+veto included):

| lane | n | p50 ms (3 runs) | p95 ms |
|---|---|---|---|
| Resident warm | 2000 | **0.058 / 0.058 / 0.058** | 0.105–0.151 |
| Spawn-per-decision (old core via shell) | 300 | 2.05 / 3.33 / 1.83 | 28.9–56.2 (load noise) |
| Python fallback in-process | 2000 | 0.024 | 0.041 |
| Resident cold first decision | 30 | 1.76 / 1.70 / 1.39 | — |

Full `ZeroPipeline.decide`:

| mode | n | p50 ms (3 runs) |
|---|---|---|
| Resident Blood | 500 | **0.46 / 0.34 / 0.27** |
| Spawn adapter injected | 300 | 2.03 / 3.02 / 1.85 |
| Blood off (pre-Blood) | 500 | 0.112 / 0.113 / 0.111 |
| Instant ack (resident mode) | 500 | 0.037 / 0.028 / 0.025 |

- Resident vs spawn p50 speedup: **lane ~32–58×, full pipeline
  ~4.4–8.8×** (spawn side swings with shared-machine load; resident p50
  was flat at 0.058 ms). Quote the resident p50, not the ratio.
- Blood lane inside pipeline: `blood_core.took_ms` p50 0.122 ms
  (lane 0.058 + pipeline validation/merge). Resident stats after
  520 decisions: 520 blood, 0 fallback/timeouts/restarts.
- Ack-first preserved: ack stamped before Blood, ack p50 ≈0.03 ms in
  all modes. Cold resident ≈1.4–1.8 ms p50 once, then warm.

## Files

- `bench_resident_vs_spawn.py` — 9,336 B,
  sha256 `7384dddeef39c093978b409a958ea8d661f50847a4c0faa1377f867cc3c8bde9`
- `bench_resident_vs_spawn.json` — 8,092 B (run 3; runs 1–2 in table),
  sha256 `6ed69919f9765790e25b0ce62b3b5b263dc8ba619672e3f9594c81ee8a8ae1c6`
- Copied trees: zero-pipeline, zero-blood-resident (binary 306,992 B),
  zero-blood-core (binary 287,920 B), zero-arabic-router,
  zero-moe-router, zero-screen-diff, zero-sync — byte-identical to
  originals. `zero_pipeline.py` sha256
  `ca0ec8c71363d277e3f1e02b0a3c8a079366658c0e060a025918d40ebace22d0`.

## Limits / honest notes

- Shared noisy VM (other slices running): p95/p99/max and spawn p50
  swing hard; resident p50 stable. Not device numbers — iPhone/Android
  RSS, battery, thermal unmeasured; Windows/ARM unproven.
- In-process Python fallback (0.024 ms) still beats the resident pipe
  (0.058 ms); resident value is the native Stdio-only isolated lane that
  can grow, not raw speed over embedded code. A Rust-embedded lane
  remains a legitimate rival.
- Keyword routing, synthetic cases only — not understanding, not proof
  of all languages. Serialized resident = one in-flight decision;
  pool only if measured need appears.
- Next speed step if wanted: trim pipeline-side validation
  (0.122 vs 0.058 ms) or pre-warm resident at app start so even the
  first decision is warm; measure on device before hot-path claims.
- Hub upload left to parent, per task.
