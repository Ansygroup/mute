"""Measured cost proxies only: mock calls, context bytes, wall/CPU time,
peak RSS. Real tokens/money are NOT measured (no model_usage) and are
never invented here. Each path runs in its own subprocess for clean RSS.

Note the honesty trap this exposes: the baseline's "model" is an instant
local stand-in, so wall time here measures only local routing overhead,
not real model latency saved. On real models the saved calls would
dominate; with stand-ins the router's hashing/selection is pure overhead.
"""
from __future__ import annotations

import json
import resource
import subprocess
import sys
import time
from pathlib import Path

ITERATIONS = 200


def run_path(mode: str) -> dict:
    from bench import build_tasks, run_baseline, run_routed
    tasks = build_tasks()
    fn = run_baseline if mode == "baseline" else run_routed
    fn(tasks)  # warm-up, untimed
    wall0, cpu0 = time.perf_counter(), time.process_time()
    for _ in range(ITERATIONS):
        result = fn(tasks)  # fresh router/mock each run: cold cache
    wall = (time.perf_counter() - wall0) / ITERATIONS
    cpu = (time.process_time() - cpu0) / ITERATIONS
    return {
        "mode": mode,
        "iterations": ITERATIONS,
        "tasks_per_run": len(tasks),
        "total_calls": result["total_calls"],
        "context_bytes": result["context_bytes"],
        "wall_ms_per_run": round(wall * 1000, 3),
        "cpu_ms_per_run": round(cpu * 1000, 3),
        "peak_rss_kb": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
    }


def main() -> None:
    if len(sys.argv) > 1:
        print(json.dumps(run_path(sys.argv[1])))
        return
    paths = {}
    for mode in ("baseline", "routed"):
        out = subprocess.run([sys.executable, __file__, mode],
                             capture_output=True, text=True, check=True)
        paths[mode] = json.loads(out.stdout)
    base, routed = paths["baseline"], paths["routed"]

    def index(key: str) -> float:
        # Cost index with baseline ("Muse=100") per proxy, separately.
        return round(100.0 * routed[key] / base[key], 2) if base[key] else 0.0

    report = {
        "proxies_measured": paths,
        "cost_index_baseline_100": {
            "mock_calls": index("total_calls"),
            "context_bytes": index("context_bytes"),
            "wall_time_local_overhead_only": index("wall_ms_per_run"),
            "cpu_time_local_overhead_only": index("cpu_ms_per_run"),
            "peak_rss": index("peak_rss_kb"),
        },
        "thresholds": {
            "stage_10x_index_le_10": "see per-proxy index above",
            "ambitious_1000x_index_le_0.1": "impossible here: protected "
                "verbatim alone is 2080 of 124188 baseline bytes "
                "(index 1.68 before any task text), and >=6 calls are "
                "forced by protected isolation (index >=10)",
        },
        "disclaimer": "Proxies only. Real tokens/money unmeasured without "
                      "model_usage; wall/CPU compare local overhead against "
                      "an instant stand-in, not real model latency.",
    }
    Path(__file__).with_name("cost.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
