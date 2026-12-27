#!/usr/bin/env python3
import json, os, resource, statistics, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
BIN = os.path.join(HERE, "teams")
CONFIGS = [
    ("نواة وحدة + عامل واحد", 1, 1),
    ("نواة وحدة + 20 عامل", 1, 20),
    ("فريقان × 10 عمال", 2, 10),
    ("5 فرق × 4 عمال", 5, 4),
    ("10 فرق × عاملان", 10, 2),
    ("20 فريقًا × عامل", 20, 1),
    ("10 فرق × 10 عمال (100 خيط)", 10, 10),
]
REPS = 7

def expected_hash():
    # independent verifier: recompute the whole workload in Python/numpy
    import numpy as np
    task = np.arange(20000, dtype=np.uint64)
    h = np.uint64(0xcbf29ce484222325) ^ (task * np.uint64(0x100000001b3))
    for r in range(20000):
        h ^= task * np.uint64(31) + np.uint64(r * 2654435761)
        h *= np.uint64(0x100000001b3)
        h ^= h >> np.uint64(29)
    total = 0
    for v in h:
        total ^= int(v)
    return f"{total:016x}"

def one_run(teams, workers):
    p = subprocess.run([BIN, str(teams), str(workers)], capture_output=True, text=True)
    out = json.loads(p.stdout.strip())
    return out

def main():
    exp = expected_hash()
    print("expected hash (independent Python):", exp)
    # warmup
    one_run(1, 2)
    results = {name: [] for name, _, _ in CONFIGS}
    for rep in range(REPS):
        order = CONFIGS if rep % 2 == 0 else list(reversed(CONFIGS))
        for name, t, w in order:
            results[name].append(one_run(t, w))
    summary = []
    for name, t, w in CONFIGS:
        runs = results[name]
        assert all(r["hash"] == exp and r["done"] == 20000 for r in runs), name
        summary.append({
            "name": name, "teams": t, "workers_per_team": w, "threads": t * w,
            "median_secs": statistics.median(r["secs"] for r in runs),
            "min_secs": min(r["secs"] for r in runs),
            "max_secs": max(r["secs"] for r in runs),
            "median_rss_kb": statistics.median(r["rss_kb"] for r in runs),
            "context_bytes": runs[0]["context_bytes"],
            "done": 20000, "hash_ok": True,
        })
    base = summary[1]["median_secs"]  # 1 kernel + 20 workers = 100
    for s in summary:
        s["time_vs_kernel100"] = round(100 * s["median_secs"] / base, 1)
        s["speedup_vs_kernel"] = round(base / s["median_secs"], 2)
    with open(os.path.join(HERE, "results.json"), "w") as f:
        json.dump({"expected_hash": exp, "reps": REPS, "summary": summary}, f, ensure_ascii=False, indent=1)
    for s in summary:
        print(f"{s['name']}: median {s['median_secs']:.4f}s ({s['min_secs']:.4f}-{s['max_secs']:.4f}) "
              f"rss {s['median_rss_kb']}KB ctx {s['context_bytes']}B time_vs_kernel={s['time_vs_kernel100']}")

if __name__ == "__main__":
    main()
