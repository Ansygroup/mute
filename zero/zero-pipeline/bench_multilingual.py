#!/usr/bin/env python3
"""Same synthetic multilingual bench before/after resident integration.

88 author-made cases, 15 languages (../zero-blood-resident/cases.json),
one warmup pass (resident spawn/caches, not counted), then 10 counted
passes = 880 pipeline decisions. Synthetic; local CPython on this
machine -- not phone, not Windows.
Run: python3 bench_multilingual.py --out bench_multilingual.json
"""
import argparse
import json
import os
import time

from zero_pipeline import ZeroPipeline

HERE = os.path.dirname(os.path.abspath(__file__))


def pct(values, q):
    values = sorted(values)
    return round(values[min(len(values) - 1, int(q * len(values)))], 3)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="bench_multilingual.json")
    ap.add_argument("--passes", type=int, default=10)
    args = ap.parse_args()
    with open(os.path.join(HERE, "..", "zero-blood-resident",
                           "cases.json"), encoding="utf-8") as f:
        cases = json.load(f)["cases"]
    pipe = ZeroPipeline("iphone11_4gb")
    for case in cases:  # warmup, not counted
        pipe.decide(text=case["text"])
    blood, total, ack = [], [], []
    applied = correct = 0
    engines = {}
    t0 = time.perf_counter()
    for _ in range(args.passes):
        for case in cases:
            s = time.perf_counter()
            t = pipe.decide(text=case["text"])
            total.append((time.perf_counter() - s) * 1000)
            blood.append(t["blood_core"]["took_ms"])
            ack.append(t["ack_latency_ms"])
            applied += bool(t["blood_core"]["applied"])
            correct += t["blood_core"].get("derivative") == case["expect"]
            engine = t["blood_core"]["engine"]
            engines[engine] = engines.get(engine, 0) + 1
    wall = time.perf_counter() - t0
    stats = pipe.blood_stats()
    pipe.close()
    result = {
        "basis": "SYNTHETIC author-made cases; measured locally in "
                 "CPython on this machine; not phone/Windows numbers",
        "cases": len(cases),
        "languages": len({c["lang"] for c in cases}),
        "decisions": len(total),
        "applied": applied, "correct_derivative": correct,
        "engines": engines,
        "blood_lane_took_ms": {"p50": pct(blood, 0.50),
                               "p95": pct(blood, 0.95)},
        "decision_ms": {"p50": pct(total, 0.50), "p95": pct(total, 0.95)},
        "ack_ms": {"p50": pct(ack, 0.50), "p95": pct(ack, 0.95)},
        "wall_seconds": round(wall, 3),
        "resident_stats_incl_warmup": stats,
        "before_resident_same_bench_2026_12_29": {
            "engine": "blood (spawn-per-decision, zero-blood-core)",
            "applied": 880, "correct_derivative": 700,
            "blood_lane_took_ms": {"p50": 1.563, "p95": 3.127},
            "decision_ms": {"p50": 1.855, "p95": 3.515},
            "ack_ms": {"p50": 0.035, "p95": 0.274},
            "wall_seconds": 1.963},
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2, ensure_ascii=False)
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
