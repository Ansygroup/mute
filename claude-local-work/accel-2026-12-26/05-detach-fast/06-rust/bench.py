#!/usr/bin/env python3
"""Synthetic benchmark: generate a deterministic file tree, verify the
Rust binary and the Python reference agree exactly, then time both
(process startup included, as a sweep tool is actually invoked).

Usage: python3 bench.py <path-to-mute-sweep-binary>
Generated data goes to ./bench-data and is removed at the end unless
--keep is passed.
"""
import json
import os
import random
import shutil
import statistics
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "bench-data")
FILES = 3000
WORDS = (
    "mute agent server client memory schedule approval sandbox browser "
    "voice provider storage kernel budget receipt workflow channel "
    "message session context window token stream desktop update"
).split()
PLANTS = ["old-name", "OLD-NAME", " old ", "xold", "oldx", "acme/old-name", "MUTE_memory_x"]


def generate():
    if os.path.exists(DATA):
        shutil.rmtree(DATA)
    rng = random.Random(20261226)
    total = 0
    for i in range(FILES):
        sub = os.path.join(DATA, f"pkg{i % 40:02d}", f"mod{i % 7}")
        os.makedirs(sub, exist_ok=True)
        lines = []
        for _ in range(rng.randint(120, 220)):
            line = " ".join(rng.choice(WORDS) for _ in range(14))
            if rng.random() < 0.06:
                line += " " + rng.choice(PLANTS)
            lines.append(line)
        blob = ("\n".join(lines) + "\n").encode()
        if i % 97 == 0:  # a few binary files
            blob = blob[:500] + b"\0" + blob[500:]
        with open(os.path.join(sub, f"file{i:04d}.txt"), "wb") as fh:
            fh.write(blob)
        total += len(blob)
    return total


def run(cmd):
    start = time.perf_counter()
    proc = subprocess.run(cmd, capture_output=True)
    elapsed = time.perf_counter() - start
    if proc.returncode != 0:
        raise SystemExit(f"command failed: {cmd}\n{proc.stderr.decode()}")
    return elapsed, proc.stdout


def main():
    binary = sys.argv[1]
    keep = "--keep" in sys.argv
    total_bytes = generate()
    # Grouped order (all --pattern, then --word-pattern) so the Python
    # reference's argument grouping matches the Rust CLI's order.
    sweep_args = [
        "--root", DATA,
        "--pattern", "old-name",
        "--pattern", "acme/old-name",
        "--pattern", "MUTE_memory_",
        "--word-pattern", "old",
        "--word-pattern", "mute",
    ]
    rust_cmd = [binary] + sweep_args
    py_cmd = [sys.executable, os.path.join(HERE, "sweep_ref.py")] + sweep_args

    _, rust_out = run(rust_cmd)
    _, py_out = run(py_cmd)
    rust_json, py_json = json.loads(rust_out), json.loads(py_out)
    agree = rust_json == py_json
    print(f"tree: {FILES} files, {total_bytes} bytes")
    print(f"outputs agree exactly: {agree}")
    print("totals:", [(p["text"], p["word"], p["total"]) for p in rust_json["patterns"]])
    print(
        "scanned/binary/symlinks:",
        rust_json["files_scanned"],
        rust_json["binary_skipped"],
        rust_json["symlinks_skipped"],
    )
    if not agree:
        raise SystemExit("MISMATCH between Rust and Python outputs")

    for label, cmd in [("rust", rust_cmd), ("python", py_cmd)]:
        times = [run(cmd)[0] for _ in range(5)]
        print(
            f"{label}: runs(s)={[round(t, 4) for t in times]} "
            f"median={statistics.median(times):.4f}s min={min(times):.4f}s"
        )
    if not keep:
        shutil.rmtree(DATA)


if __name__ == "__main__":
    main()
