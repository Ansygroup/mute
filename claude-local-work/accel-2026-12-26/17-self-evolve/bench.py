#!/usr/bin/env python3
"""Independent verifier + bench. Replicates stream & work in Python,
recomputes expected fingerprint per epoch, compares both Rust modes."""
import json, os, resource, statistics, subprocess, sys, time

EPOCHS, PER, REPS = 10, 5000, 5
MASK = (1 << 64) - 1

def lcg(s):
    s = (s * 6364136223846793005 + 1442695040888963407) & MASK
    return s, s >> 33

def stream(epoch, n, uniq):
    s = 0x9e3779b97f4a7c15 ^ ((epoch * 0x2545f4914f6cdd1d) & MASK)
    hot_base = epoch * 137
    out = []
    for _ in range(n):
        s, r = lcg(s); ty = r % 20
        s, r = lcg(s); hot = r % 100 < 60
        if hot:
            s, r = lcg(s); key = hot_base + r % 500; ty = key % 20
        else:
            uniq[0] += 1; key = 1_000_000 + uniq[0]
        out.append((ty, key))
    return out

def work(ty, key):
    x = ((key * 2654435761) & MASK) ^ ((ty * 40503) & MASK) ^ 0x12345678
    h = 1469598103934665603
    for _ in range(20 + ((key + ty) % 50)):
        x ^= (x << 13) & MASK; x &= MASK
        x ^= x >> 7
        x ^= (x << 17) & MASK; x &= MASK
        for _ in range(8):
            h ^= x & 0xff; h = (h * 1099511628211) & MASK
            x = ((x << 7) | (x >> 57)) & MASK
    return h

def expected_fingerprints():
    uniq = [0]; fps = []
    for e in range(EPOCHS):
        fp = 1469598103934665603
        for ty, key in stream(e, PER, uniq):
            fp ^= work(ty, key); fp = (fp * 1099511628211) & MASK
        fps.append(f"{fp:016x}")
    return fps

def run(mode):
    t0 = time.perf_counter()
    p = subprocess.run(["./evolve-bin", mode, str(EPOCHS), str(PER)],
                       capture_output=True, text=True, check=True)
    wall = time.perf_counter() - t0
    rss_kb = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
    rows = [json.loads(l) for l in p.stdout.splitlines()]
    return wall, rss_kb, rows

def main():
    exp = expected_fingerprints()
    results = {}
    for rep in range(REPS):
        for mode in (["baseline", "evolve"] if rep % 2 == 0 else ["evolve", "baseline"]):
            wall, rss, rows = run(mode)
            stats = [r for r in rows if r.get("mode") == mode]
            assert [s["fingerprint"] for s in stats] == exp, f"{mode} fingerprint mismatch"
            assert all(s["correct"] == PER for s in stats)
            results.setdefault(mode, []).append((wall, rss, rows))
    summary = {"epochs": EPOCHS, "per_epoch": PER, "reps": REPS,
               "expected_fingerprints": exp}
    for mode, runs in results.items():
        med = sorted(runs, key=lambda r: r[0])[len(runs) // 2]
        stats = [r for r in med[2] if r.get("mode") == mode]
        summary[mode] = {
            "wall_s_median": statistics.median(r[0] for r in runs),
            "wall_s_all": [round(r[0], 4) for r in runs],
            "rss_kb_max_child": max(r[1] for r in runs),
            "context_bytes_total": sum(s["context_bytes"] for s in stats),
            "cost_units_total": sum(s["cost_units"] for s in stats),
            "retries_total": sum(s["retries"] for s in stats),
            "cache_hits_total": sum(s["cache_hits"] for s in stats),
            "computed_total": sum(s["computed"] for s in stats),
            "per_epoch": stats,
            "gates": [r for r in med[2] if "gate" in r],
        }
    b, e = summary["baseline"], summary["evolve"]
    summary["ratios_evolve_vs_baseline100"] = {
        k: round(100 * e[k] / b[k], 2) for k in
        ["wall_s_median", "context_bytes_total", "cost_units_total"]}
    summary["speedup_x"] = round(b["wall_s_median"] / e["wall_s_median"], 2)
    with open("results.json", "w") as f:
        json.dump(summary, f, indent=1)
    print(json.dumps({k: summary[k] for k in
          ["ratios_evolve_vs_baseline100", "speedup_x"]}, indent=1))
    for mode in ("baseline", "evolve"):
        s = summary[mode]
        print(mode, "wall", round(s["wall_s_median"], 4), "ctx", s["context_bytes_total"],
              "cost", s["cost_units_total"], "retries", s["retries_total"],
              "hits", s["cache_hits_total"], "computed", s["computed_total"])
    print("gates", summary["evolve"]["gates"])
    print("epoch0 vs epoch9 evolve:",
          summary["evolve"]["per_epoch"][0], summary["evolve"]["per_epoch"][-1])

if __name__ == "__main__":
    main()
