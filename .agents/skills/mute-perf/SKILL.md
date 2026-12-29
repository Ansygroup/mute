---
name: mute-perf
description: Measure and protect Mute's speed and small footprint. Use when benchmarking startup, checking dependency weight, or before merging anything that adds a dependency or slows startup.
---

# Mute perf

- One check: `node scripts/perf-report.mjs` runs the dependency audit, the lazy-load check and a server module-load benchmark, each against `perf-budgets.json`.
- The budgets live in `perf-budgets.json` and nowhere else: `depCount 60`, `depSizeMB 1800`, `serverLoadMs 15000`, `webDistMB 15`. Read them there rather than from an example here, because an example drifts.
- Measured 2026-12-23 at `14d178a` on a 4-core box, with `pnpm install --frozen-lockfile` and `node scripts/perf-report.mjs --runs 3`: 52 dependencies, `node_modules` 1,421 MB (largest: bun 410 MB, onnxruntime-web 138 MB, lucide-react 37 MB), server module load 3,838 to 5,949 ms across runs (median 3,890 of three), web `dist` 8.9 MB (largest: the pdf worker at 1.3 MB). Those are one box's numbers, not a runner's, and the spread is the point: the same probe on the same box measured 5,400 ms on a later single run, so a budget set from one run would be a guess. The 15,000 ms server budget has never been measured on CI at all, which makes it the loosest of the four; the next person holding a real perf log should set it from that.
- Startup on a device is not this: `docs/measure.md` holds boot-to-ready, idle RSS and peak RAM/CPU per merge to main and nightly, written by the measure workflow, and `.github/measure/baselines.json` holds the ceilings they are checked against.
- `node scripts/bench-startup.mjs --runs 5 -- node scripts/start.mjs --version` times any entry command; set `MUTE_START_BUDGET_MS` to fail on a regression.
- Rule of thumb: a new runtime dependency is lazy-loaded (dynamic import) or justified in the commit message; keep cold start under the budget on a small machine (2 cores, 8 GB).
- Heavy deps that must stay dynamic: `@whiskeysockets/baileys`, `agent-browser`, `typescript`, `@huggingface/transformers`, `onnxruntime-web`.
- Tests: tests/bench-startup.test.sh, tests/dep-audit.test.sh, tests/lazy-load-check.test.sh, tests/perf-report.test.sh and tests/web-budget.test.sh run offline, no services needed.
- Plugin manifest: plugins/mute-perf/plugin.json.
