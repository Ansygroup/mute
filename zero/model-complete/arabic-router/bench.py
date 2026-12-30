#!/usr/bin/env python3
"""Bench zero_arabic_router on the SYNTHETIC labelled set.

Accuracy here is synthetic-set accuracy only: the utterances were
invented by the same author as the keyword tables, so this measures
coverage/consistency, NOT real-user Arabic quality. Latency is local
CPython on this machine, NOT a phone measurement.
"""
import json
import platform
import statistics
import time
from collections import Counter, defaultdict

from synthetic_cases import CASES, EDGE_CASES
from zero_arabic_router import ArabicRouter


def accuracy(router, **kw):
    per_dialect = defaultdict(lambda: [0, 0])
    per_deriv = defaultdict(lambda: [0, 0])
    misses, escalated = [], 0
    for text, dialect, expected in CASES:
        out = router.route(text, **kw)
        ok = out["primary"] == expected
        per_dialect[dialect][0] += ok
        per_dialect[dialect][1] += 1
        per_deriv[expected][0] += ok
        per_deriv[expected][1] += 1
        escalated += out["escalate_big"]
        if not ok:
            misses.append({"text": text, "dialect": dialect,
                           "expected": expected, "got": out["primary"],
                           "scores": out["scores"]})
    total_ok = sum(v[0] for v in per_dialect.values())
    return {
        "cases": len(CASES),
        "correct": total_ok,
        "accuracy": round(total_ok / len(CASES), 4),
        "per_dialect": {k: {"correct": v[0], "total": v[1],
                            "accuracy": round(v[0] / v[1], 4)}
                        for k, v in sorted(per_dialect.items())},
        "per_derivative": {k: {"correct": v[0], "total": v[1],
                               "accuracy": round(v[0] / v[1], 4)}
                           for k, v in sorted(per_deriv.items())},
        "escalated_on_clear_cases": escalated,
        "misses": misses,
    }


def main():
    router = ArabicRouter()
    main_acc = accuracy(router)
    ablation = accuracy(router, apply_normalisation=False)

    edge_ok, edge_detail = 0, []
    for text, expected_escalate in EDGE_CASES:
        out = router.route(text)
        ok = out["escalate_big"] == expected_escalate
        edge_ok += ok
        edge_detail.append({"text": text,
                            "expected_escalate": expected_escalate,
                            "got_escalate": out["escalate_big"],
                            "primary": out["primary"],
                            "reasons": out["escalation_reasons"]})

    # Latency: warm up, then time every case repeatedly, per-call.
    texts = [t for t, _, _ in CASES]
    for t in texts:
        router.route(t)
    samples_us = []
    reps = 200
    for _ in range(reps):
        for t in texts:
            start = time.perf_counter_ns()
            router.route(t)
            samples_us.append((time.perf_counter_ns() - start) / 1000.0)
    samples_us.sort()

    def pct(p):
        return round(samples_us[min(len(samples_us) - 1,
                                     int(p * len(samples_us)))], 1)

    results = {
        "basis": "SYNTHETIC labelled utterances invented by the module "
                 "author; accuracy is coverage/consistency on that set, "
                 "not real-user Arabic quality. Latency measured "
                 "locally in CPython on this machine, not on a phone.",
        "python": platform.python_version(),
        "synthetic_accuracy": main_acc,
        "ablation_no_normalisation_accuracy": ablation["accuracy"],
        "ablation_no_normalisation_per_dialect": ablation["per_dialect"],
        "edge_cases": {"total": len(EDGE_CASES), "correct": edge_ok,
                       "detail": edge_detail},
        "latency_us_per_route_local_cpython": {
            "calls": len(samples_us),
            "p50": pct(0.50), "p95": pct(0.95), "p99": pct(0.99),
            "mean": round(statistics.fmean(samples_us), 1),
        },
        "dialect_counts": dict(Counter(d for _, d, _ in CASES)),
    }
    with open("results.json", "w", encoding="utf-8") as fh:
        json.dump(results, fh, ensure_ascii=False, indent=1)
    print(json.dumps({k: results[k] for k in
                      ("synthetic_accuracy", "edge_cases",
                       "latency_us_per_route_local_cpython")},
                     ensure_ascii=False, indent=1)[:4000])
    print("ablation_no_normalisation_accuracy:",
          results["ablation_no_normalisation_accuracy"])


if __name__ == "__main__":
    main()
