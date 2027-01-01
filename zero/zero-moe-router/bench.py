#!/usr/bin/env python3
"""Bench zero_moe_router_budget on SYNTHETIC task streams.

Measured here: routing wall-time per call (this machine), counts,
cache-hit rate, and resident-MB accounting. NOT measured: real model
sizes / energy / quality -- the specialist table is synthetic, so MB
and energy figures are arithmetic on invented estimates, labelled so
in the output. Streams are seeded and reproducible.
"""
import json
import random
import statistics
import sys
import time

from zero_moe_router import LOAD_ALL_MB, SPECIALISTS, MoeRouter

DOMAINS = ["code", "security", "media", "game", "chat",
           "research", "creative", "phone", "data"]
# Bursty weights: users stay in a domain for a while (synthetic).
STAY = 0.62


def stream(rng, n):
    """Yield (task_type, scores, complexity). Bursty Markov-ish:
    mostly repeat the previous domain, sometimes switch; ~30% of
    specialist tasks carry a plausible secondary domain."""
    cur = "chat"
    for _ in range(n):
        if rng.random() > STAY:
            cur = rng.choice(DOMAINS)
        if cur == "chat":
            yield cur, {}, rng.uniform(0.05, 0.4)
            continue
        # 15% cross-domain query inside a session (task_type stays the
        # session domain; the score primary differs) -- this is where
        # prefetch can actually help, since the predicted specialist
        # is not the one just loaded.
        primary = cur
        if rng.random() < 0.15:
            primary = rng.choice([d for d in DOMAINS
                                  if d not in (cur, "chat")])
        scores = {primary: rng.uniform(0.55, 0.98)}
        if rng.random() < 0.30:
            other = rng.choice([d for d in DOMAINS
                                if d not in (primary, "chat")])
            scores[other] = scores[primary] * rng.uniform(0.4, 0.95)
        yield cur, scores, rng.uniform(0.1, 1.0)


def run(name, device, n, seed, **state):
    rng = random.Random(seed)
    router = MoeRouter(device)
    times_ms, served = [], {0: 0, 1: 0, 2: 0}
    selected = hits = degraded_tasks = 0
    for task, scores, complexity in stream(rng, n):
        t0 = time.perf_counter()
        out = router.route(task, scores, complexity=complexity, **state)
        times_ms.append((time.perf_counter() - t0) * 1000)
        served[len(out["specialists"])] += 1
        selected += len(out["specialists"])
        hits += len(out["cache_hits"])
        degraded_tasks += bool(out["degraded"])
    times_ms.sort()
    stats = router.stats()
    return {
        "scenario": name, "device": device, "tasks": n,
        "state": {k: v for k, v in state.items()},
        "routing_ms_measured": {
            "mean": round(statistics.mean(times_ms), 4),
            "p50": round(statistics.median(times_ms), 4),
            "p95": round(times_ms[int(0.95 * (n - 1))], 4),
            "max": round(times_ms[-1], 4)},
        "peak_resident_mb_synthetic_table": stats["peak_resident_mb"],
        "load_all_mb_synthetic_table": LOAD_ALL_MB,
        "peak_vs_load_all_pct": round(
            100 * stats["peak_resident_mb"] / LOAD_ALL_MB, 1),
        "served_pct": {f"{k}_specialists": round(100 * v / n, 1)
                       for k, v in served.items()},
        "cache_hit_rate_selected": round(hits / selected, 4)
        if selected else None,
        "selected_total": selected, "cache_hits": hits,
        "loads": stats["loads"], "evictions": stats["evictions"],
        "prefetches": stats["prefetches"],
        "prefetch_used": stats["prefetch_used"],
        "degraded_tasks_pct": round(100 * degraded_tasks / n, 1),
    }


def main():
    n = 3000
    results = {
        "skill": "zero_moe_router_budget",
        "date": "2026-12-29",
        "basis": "SYNTHETIC task streams (seeded) + SYNTHETIC size/"
                 "energy table; routing ms and counts MEASURED "
                 "locally; MB figures are arithmetic on the "
                 "synthetic table, not measured model sizes",
        "specialists": sorted(SPECIALISTS),
        "scenarios": [
            run("mixed_iphone11", "iphone11_4gb", n, 20261229,
                battery_pct=80),
            run("mixed_modern_phone", "modern_phone", n, 20261229,
                battery_pct=80),
            run("mixed_laptop", "laptop", n, 20261229, battery_pct=80,
                charging=True),
            run("low_battery_iphone11", "iphone11_4gb", n, 7,
                battery_pct=18),
            run("battery_critical_iphone11", "iphone11_4gb", n, 7,
                battery_pct=8),
            run("thermal_serious_iphone11", "iphone11_4gb", n, 11,
                battery_pct=80, thermal="serious"),
            run("thermal_critical_iphone11", "iphone11_4gb", n, 11,
                battery_pct=80, thermal="critical"),
        ],
    }
    print(json.dumps(results, indent=1))
    with open("results.json", "w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=1)
    return 0


if __name__ == "__main__":
    sys.exit(main())
