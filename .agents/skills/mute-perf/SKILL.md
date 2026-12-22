---
name: mute-perf
description: Measure and protect Mute's speed and small footprint. Use when benchmarking startup, checking dependency weight, or before merging anything that adds a dependency or slows startup.
---

# Mute perf

- Startup: `node scripts/bench-startup.mjs --runs 5 -- node scripts/start.mjs --version` (or any entry command). Set `MUTE_START_BUDGET_MS` to fail when the median regresses.
- Weight: `node scripts/dep-audit.mjs --count-budget 80 --size-budget-mb 800`. Flags heavy deps (@huggingface/transformers, playwright, baileys, sharp, electron) as lazy-load candidates.
- Rule of thumb: new runtime deps must be lazy-loaded (dynamic import) or justified in the commit message; keep cold start under the budget on a small machine (2 cores, 8GB).
- One check: `node scripts/perf-report.mjs` runs dep-audit, lazy-load check and a startup baseline in one go.
- Tests: tests/bench-startup.test.sh, tests/dep-audit.test.sh, tests/lazy-load-check.test.sh and tests/perf-report.test.sh run offline, no services needed.
- Plugin manifest: plugins/mute-perf/plugin.json.
