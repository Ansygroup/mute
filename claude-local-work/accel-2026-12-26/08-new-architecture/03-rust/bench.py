#!/usr/bin/env python3
"""Honest benchmark: Rust mute-pack vs Node/Python references.

Deterministic synthetic corpus (fixed seed, invented vocabulary):
20,000 chunks x 80 terms from a 3,000-term Arabic/English vocabulary
with Zipf-like weights, an 8-term query, budget 4,000 approx tokens.
Each implementation is a fresh process with the batch on stdin
(startup included), 5 runs, median reported. Outputs must be
byte-identical or the benchmark fails. Also measures tiny-input
startup (30 runs, median) to price the process boundary.
"""
import random
import statistics
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).parent
RUST = HERE / "target" / "release" / "mute-pack"


def corpus() -> bytes:
    rng = random.Random(20261226)
    vocab = [f"مصطلح{i}" if i % 2 == 0 else f"term{i}" for i in range(3000)]
    weights = [1.0 / (i + 10) for i in range(3000)]
    query = " ".join(vocab[i] for i in [4, 50, 200, 800, 11, 301, 1500, 42])
    parts = ["4000", query]
    for d in range(20000):
        if d:
            parts.append("===DOC===")
        parts.append(" ".join(rng.choices(vocab, weights=weights, k=80)))
    return ("\n".join(parts) + "\n").encode()


def run(cmd, data):
    times, out = [], None
    for _ in range(5):
        t0 = time.perf_counter()
        r = subprocess.run(cmd, input=data, capture_output=True)
        times.append(time.perf_counter() - t0)
        assert r.returncode == 0, (cmd, r.stderr.decode())
        if out is None:
            out = r.stdout
        assert r.stdout == out, f"nondeterministic output from {cmd}"
    return statistics.median(times), out


def startup(cmd, data):
    times = []
    for _ in range(30):
        t0 = time.perf_counter()
        r = subprocess.run(cmd, input=data, capture_output=True)
        times.append(time.perf_counter() - t0)
        assert r.returncode == 0
    return statistics.median(times) * 1000


def main():
    data = corpus()
    impls = [
        ("rust", [str(RUST)]),
        ("node", ["node", str(HERE / "ref.mjs")]),
        ("python", [sys.executable, str(HERE / "ref.py")]),
    ]
    print(f"corpus_bytes={len(data)} docs=20000 terms_per_doc=80 vocab=3000 budget=4000")
    results = {}
    for name, cmd in impls:
        median, out = run(cmd, data)
        results[name] = (median, out)
        print(f"{name}: median={median:.3f}s")
    outputs = {out for _, out in results.values()}
    assert len(outputs) == 1, "outputs differ between implementations"
    summary = results["rust"][1].decode().strip().splitlines()[-1]
    print(f"identical_output=yes {summary}")
    print(f"speedup_vs_node={results['node'][0] / results['rust'][0]:.2f}x")
    print(f"speedup_vs_python={results['python'][0] / results['rust'][0]:.2f}x")
    tiny = "100\nذاكرة سياق\nذاكرة سياق ملف\n===DOC===\nبيت شجرة\n".encode()
    for name, cmd in impls:
        print(f"startup_{name}_median_ms={startup(cmd, tiny):.2f}")


if __name__ == "__main__":
    main()
