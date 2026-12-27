#!/usr/bin/env python3
"""Benchmark: Rust slice vs optimized Python and Node references.

Deterministic synthetic corpus (fixed seed, invented vocabulary — no user
or repository text). Each implementation runs as a fresh process with the
corpus on stdin, exactly as a batch sidecar would be invoked, so process
startup is included for all three. Outputs must match exactly or the
benchmark fails. Median of 5 runs is the reported number.

Usage: python3 bench.py [path-to-rust-release-binary]
"""
import random
import statistics
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
VOCAB = [
    "أحمد", "احمد", "مدرسة", "مدرسه", "ذَاكِرَة", "ذاكرة", "على", "علي",
    "سؤال", "سلام", "سرعة", "خفيف", "سياق", "فهرس", "بحث", "نص",
    "mute", "Mute", "context", "memory", "index", "fast", "light",
    "٢٠٢٦", "2026", "token42", "batch", "linux",
]
SEPS = [" ", " ", " ", "، ", ". ", "\n", " — "]


def corpus(tokens: int = 1_500_000) -> bytes:
    rng = random.Random(20261226)
    parts = []
    for _ in range(tokens):
        parts.append(rng.choice(VOCAB))
        parts.append(rng.choice(SEPS))
    return "".join(parts).encode()


def timed(cmd: list[str], data: bytes, runs: int = 5) -> tuple[str, float, float]:
    times, out = [], ""
    for _ in range(runs):
        start = time.perf_counter()
        proc = subprocess.run(cmd, input=data, capture_output=True, check=True)
        times.append(time.perf_counter() - start)
        out = proc.stdout.decode().strip()
    return out, statistics.median(times), min(times)


def main() -> None:
    rust_bin = sys.argv[1] if len(sys.argv) > 1 else str(
        HERE / "target" / "release" / "mute-context"
    )
    data = corpus()
    print(f"corpus: {len(data)} bytes, synthetic, seed 20261226")
    results = {}
    for name, cmd in [
        ("rust", [rust_bin]),
        ("python", [sys.executable, str(HERE / "ref.py")]),
        ("node", ["node", str(HERE / "ref.mjs")]),
    ]:
        out, median, best = timed(cmd, data)
        results[name] = (out, median, best)
        print(f"{name:7s} median={median:.3f}s min={best:.3f}s  {out}")
    outputs = {out for out, _, _ in results.values()}
    if len(outputs) != 1:
        print("MISMATCH: implementations disagree", file=sys.stderr)
        sys.exit(1)
    rust_median = results["rust"][1]
    for name in ("python", "node"):
        print(f"rust vs {name}: {results[name][1] / rust_median:.2f}x (median)")


if __name__ == "__main__":
    main()
