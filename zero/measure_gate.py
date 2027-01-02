"""Original measurement/replay gate for one real Zero hot function.

Idea only, rebuilt originally: measure the slowest function, replay
recorded + edge + held-out inputs, activate the candidate only when the
output is identical and it is faster. Includes an A/A control so noise
cannot fake a win. No external code, no recorded private inputs.
"""
import statistics
import time


def dedupe_baseline(lines):
    """Current context-pack dedupe: first occurrence wins, order kept."""
    out = []
    for line in lines:
        if line not in out:
            out.append(line)
    return out


def dedupe_candidate(lines):
    seen = set()
    out = []
    for line in lines:
        if line not in seen:
            seen.add(line)
            out.append(line)
    return out


def _time(fn, arg, runs):
    samples = []
    for _ in range(runs):
        start = time.perf_counter()
        fn(arg)
        samples.append((time.perf_counter() - start) * 1000)
    samples.sort()
    return {
        "p50_ms": round(statistics.median(samples), 4),
        "p95_ms": round(samples[min(len(samples) - 1, int(len(samples) * 0.95))], 4),
    }


def run_gate(recorded, edge, held_out, bench_arg, runs=30):
    cases = recorded + edge + held_out
    identical = sum(
        1 for c in cases if dedupe_baseline(c) == dedupe_candidate(c)
    )
    base = _time(dedupe_baseline, bench_arg, runs)
    cand = _time(dedupe_candidate, bench_arg, runs)
    aa = _time(dedupe_baseline, bench_arg, runs)
    noise = abs(aa["p50_ms"] - base["p50_ms"])
    gain = base["p50_ms"] - cand["p50_ms"]
    activate = identical == len(cases) and gain > max(noise, base["p50_ms"] * 0.05)
    return {
        "cases": len(cases),
        "identical": identical,
        "recorded": len(recorded),
        "edge": len(edge),
        "held_out": len(held_out),
        "baseline": base,
        "candidate": cand,
        "aa_control_p50_ms": aa["p50_ms"],
        "speedup_p50": round(base["p50_ms"] / cand["p50_ms"], 2)
        if cand["p50_ms"] else None,
        "activate": activate,
    }
