# zero_moe_router_budget

Original, stdlib-only budget router for small Zero. Idea only from the
2026-12-29 research note item 1 (MobileMoE shape: always-on shared
expert, 8 routed specialists max, INT4). No code, weights, prompts or
formats copied from any paper or project. Nothing pushed/published.

## Contract

- **Shared expert first, always**: `core` is always resident, never
  evicted, answers instantly; specialists only refine.
- **At most 2 routed specialists per task**, from exactly 8:
  `security, code, media, game, research, creative, phone, data`.
- **Explicit budgets, all must hold**: RAM MB (shared + resident ≤
  device budget), battery % (≤25% not charging → max 1; ≤10% →
  shared-only; charging cancels), thermal (`serious` → max 1,
  `critical` → shared-only), optional per-task energy budget.
- **LRU residency**: loaded specialists stay (max 4 resident, hard
  cap even on laptop/big Zero); loading evicts the coldest
  non-selected specialist; one that cannot fit is dropped with a
  named `degraded` reason — never forced, never load-all.
- **Prefetch**: predicts the next specialist from the current task
  type (synthetic transition table) and loads it only into free
  headroom — never evicts, never on low/unknown battery / serious+
  thermal, and never past the per-task energy budget.
- **Invalid inputs fail conservative, never unlimited**: unknown/NaN
  battery reads as critical (shared-only), NaN/inf RAM budget raises,
  non-finite scores are dropped (finite ones clamp to 0..1), NaN
  complexity means simple, non-finite energy budget means shared-only.
- **Fit-check before evicting**: the wanted set must co-reside before
  any eviction, so a pair that cannot fit loses its tail without
  wasting evictions. **Anti-thrash admission**: a specialist evicted
  within 8 turns is not reloaded on alternating demand (consecutive
  repeat demand re-admits it), so game/media/code rotation no longer
  loads+evicts every turn.
- **Resident bonus** (×1.15, ranking only): a loaded specialist beats
  a marginally higher-scored cold one, avoiding a flash reload.
- Second specialist needs score ≥ 0.55 × first **and** complexity
  ≥ 0.45; below score 0.35 nothing loads (chat = shared-only).

```python
from zero_moe_router import MoeRouter
r = MoeRouter("iphone11_4gb")          # 4 GB class, 1400 MB budget
out = r.route("code", {"code": 0.9, "security": 0.6},
              complexity=0.7, battery_pct=80, thermal="nominal")
# out: shared="core", specialists=[...0..2], resident, resident_mb,
# cache_hits, loaded, evicted, prefetched, degraded=[reasons]
```

CLI: `python3 zero_moe_router.py status|route --device … --scores code:0.9`

## Mapping to zero_graph derivatives

`zero_graph.py` (read-only reference, not edited) already names the
same 9 derivatives. Mapping is 1:1: its `core` = this shared expert;
its other 8 = these routed specialists. Integration: normalise
`zero_graph.route()` scores to 0..1 and pass them as `scores`;
`primary`/`secondary` become candidates, but this router has the
final say under RAM/battery/thermal budgets and may drop the
secondary (or both) with a named reason. `ram_mb` values deliberately
match zero_graph's planning estimates so both routers agree until
real weights exist. zero_graph decides *what* is relevant and
whether to escalate to big Zero; this router decides *what may be
resident* on this device right now.

## Small vs big Zero

- **Small (on-device)**: this router as-is. Shared + ≤2 specialists,
  ≤4 resident, download-on-demand per specialist, never all 8.
  iPhone 11-class budget 1400 MB: heaviest pair (game+code) degrades
  to one specialist by design.
- **Big (own cloud)**: same contract, `big_zero` profile; the 4-
  resident cap still applies per session so specialist derivatives
  stay internal and bounded; escalation from small Zero arrives as a
  task with scores, not as a model swap. User only ever sees Zero.

## Honest basis — synthetic vs measured

- **Synthetic (invented planning estimates, not claims)**: all
  params/INT4 MB/RAM MB/energy units, device RAM budgets, transition
  probabilities, thresholds, and the bench task streams (seeded).
- **Measured locally 2026-12-29**: routing wall-time, served mix,
  cache-hit rate, load/eviction/prefetch counts on those streams
  (`results.json`). MB figures are arithmetic on the synthetic
  table, not measured model sizes.
- **Fixed 2026-12-29 (audit must-fixes, regression-tested):** finite/
  range validation (unknown battery = low), prefetch under the energy
  budget, honest energy accounting (`energy_units` = compute + load
  energy actually spent, recomputed from selected specialists;
  `compute_energy_units`/`load_energy_units` split out — load cost is
  a synthetic per-MB constant, still not measured), fit-check before
  evicting, anti-thrash reload cooldown. Bench iPhone profile now:
  peak 1,280/4,480 MB (28.6% of load-all, synthetic table), loads
  1,017/3,000 tasks (was 1,402), evictions 1,016, prefetches 21
  (16 used; was 51/28 — cooldown also blocks some prefetches),
  degraded tasks 21.2% (includes anti-thrash refusals: fewer loads
  traded against some specialist-less turns — a policy trade-off to
  tune with real weights, not a free win).
- **Not measured / gaps**: real weight sizes, flash-load latency and
  energy, answer quality with 0/1/2 specialists, Arabic quality,
  battery/thermal behaviour and the 1,400 MB budget on a real
  iPhone 11, storage/download budget (residency cap ≠ download cap;
  over time all 8 could be downloaded — "not all download" needs a
  storage budget this router does not have). Battery/thermal caps
  count specialists, not cost (one expensive specialist at 11%
  battery is allowed; charging cancels the cap) — policy, unmeasured.

## Files

- `zero_moe_router.py` — router + tables + CLI
- `test_zero_moe_router.py` — 23 tests (`python3 -m unittest`; 8 are
  audit regression tests)
- `bench.py` — synthetic streams → `results.json`
