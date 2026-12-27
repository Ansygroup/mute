# Mute integration / CI / review plan

1. Land this slice as ONE whole draft batch. No partial push. Full diff
   shown before any approval card.
2. Wiring point: inject this engine at the Mute channel submit seam;
   WhatsApp/Telegram providers are the door. Kill switch off disables
   this engine. No schema change.
3. Real drivers next, each behind the same seam: model provider with
   `model_usage` accounting, browser, voice, device/Take Control,
   transactional persistence. Danger (money/publishing/destructive) stays
   on the approval path; the kernel never executes it.
4. CI: `cargo test --offline`, clippy/fmt, Mute CI green on the exact
   head, no skipped tests to hide failures. Desktop tests are not run
   by CI today — say so in the PR body.
5. Independent review of the same diff in parallel. Merge only after CI
   green + review + explicit approval for that PR. No merge, main, or
   deploy without it.
6. Measure before claiming: frozen real-task set, held-out tasks,
   success with evidence, real cost per success from `model_usage`,
   time, context, interventions. Synthetic ratios in REPORT.md are not
   production savings.
7. Rollback: kill switch off; evolution changes roll back instantly via
   the gate log.
