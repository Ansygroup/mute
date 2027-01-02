"""Local measurement for the original Zero recursive harness.

Synthetic gate cases plus real-material request phrases. This measures
routing/review logic and latency only. It does not prove Zero generation,
Arabic speech, Windows, iPhone 11, RAM, or battery.
"""
import json
import statistics
import time

from harness import (
    Experiment,
    Harness,
    Probe,
    Task,
    compose,
    review_experiment,
    route_blood,
)


def timed(fn, runs=200):
    samples = []
    for _ in range(runs):
        start = time.perf_counter()
        fn()
        samples.append((time.perf_counter() - start) * 1000)
    samples.sort()
    return {
        "p50_ms": round(statistics.median(samples), 4),
        "p95_ms": round(samples[int(len(samples) * 0.95)], 4),
    }


def main():
    task = Task(
        "measure", "finish the measured engine", "ear", "engine",
        "held-out-pass", review_day=10, budget_latency_ms=500,
        senses=("ear", "context", "memory"),
    )
    base = Harness(1, {"skills": "base", "guardrails": "owner gates"})
    probes = []
    for i in range(48):
        probes.append(Probe(
            "p%d" % i, "domain", {"skills": "candidate-%d" % i},
            [0.9, 0.4, 0.62, 0.9][i % 4], 0.6,
            [100, 100, 100, 5][i % 4],
            latency_ms=100, baseline_latency_ms=100,
        ))
    # Baseline: accept every proposal. Candidate: compose gated probes.
    baseline_adopted = len(probes)
    gated = compose(task, base, probes[:1])
    reviews = []
    for i in range(24):
        exp = Experiment(
            task, 0.5, 0.5 + [0.3, -0.3, 0.01, 0.3][i % 4],
            [100, 100, 100, 5][i % 4], 10, "local", "lesson",
        )
        reviews.append(review_experiment(exp)["decision"])
    phrases = [
        ("اسمع كلامي باللهجة", "ear"),
        ("شوف الشاشة", "eye"),
        ("تكلم عربي", "tongue"),
        ("اضغط الزر", "touch"),
        ("افتكر التصميم", "memory"),
        ("لخص الملف", "context"),
        ("listen to voice", "ear"),
        ("see screen", "eye"),
        ("speak Arabic", "tongue"),
        ("tap app", "touch"),
        ("remember memory", "memory"),
        ("summarize file", "context"),
    ]
    controls = ["", "123", "!!!!", "zz qq"]
    result = {
        "probe_cases": 48,
        "baseline_accept_all": baseline_adopted,
        "gated_first_probe_adopted": len(gated["adopted"]),
        "review_cases": 24,
        "review_keep": reviews.count("keep"),
        "review_revert": reviews.count("revert"),
        "review_extend": reviews.count("extend"),
        "routing_cases": len(phrases),
        "routing_correct": sum(
            route_blood(text)["route"] == want for text, want in phrases
        ),
        "controls": len(controls),
        "controls_escalated": sum(
            route_blood(text)["route"] == "escalate" for text in controls
        ),
        "compose_latency": timed(lambda: compose(task, base, probes[:4])),
        "route_latency": timed(
            lambda: [route_blood(text) for text, _ in phrases]
        ),
        "limits": (
            "synthetic/local gate logic only; no generation, speech, "
            "Windows, iPhone 11, RAM, or battery proof"
        ),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
