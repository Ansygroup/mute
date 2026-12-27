#!/usr/bin/env python3
"""Run a bench binary N times; report wall, peak child RSS, median metrics.

RSS: resource.getrusage(RUSAGE_CHILDREN).ru_maxrss (KiB on Linux) = peak
resident set of the largest child waited for. Numeric key=value lines from
the binary are aggregated by median across runs. Synthetic load only.
Usage: measure.py BIN RUNS [extra args passed to BIN]
"""
import resource
import statistics
import subprocess
import sys
import time

BIN = sys.argv[1]
RUNS = int(sys.argv[2]) if len(sys.argv) > 2 else 5
EXTRA = sys.argv[3:]

walls, metrics = [], {}
for i in range(RUNS):
    t0 = time.perf_counter()
    proc = subprocess.run([BIN, *EXTRA], capture_output=True, text=True, check=True)
    walls.append(time.perf_counter() - t0)
    print(f"run{i + 1}_wall_s={walls[-1]:.3f}")
    for line in proc.stdout.splitlines():
        if "=" in line:
            key, _, val = line.partition("=")
            try:
                metrics.setdefault(key.strip(), []).append(float(val.split()[0]))
            except (ValueError, IndexError):
                pass

peak_kib = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
print(f"peak_rss_kib={peak_kib}")
print(f"peak_rss_mib={peak_kib / 1024:.2f}")
print(f"wall_median_s={statistics.median(walls):.3f}")
print("--- median metrics ---")
for key in sorted(metrics):
    print(f"{key}={statistics.median(metrics[key]):.4g}")

# Optional: SAMPLE_RSS=1 -> also sample child RSS via ps while it runs.
# (ru_maxrss in this sandbox reports ~12.4MiB even for /bin/true, so the
# ps sample of a holding process is the trustworthy absolute number.)
import os
if os.environ.get("SAMPLE_RSS"):
    proc = subprocess.Popen([BIN, *EXTRA], stdout=subprocess.PIPE, text=True)
    peak = 0
    while proc.poll() is None:
        out = subprocess.run(["ps", "-o", "rss=", "-p", str(proc.pid)],
                             capture_output=True, text=True).stdout.strip()
        if out:
            peak = max(peak, int(out.split()[0]))
        time.sleep(0.02)
    print(proc.stdout.read(), end="")
    print(f"ps_sampled_peak_rss_kib={peak}")
    print(f"ps_sampled_peak_rss_mib={peak / 1024:.2f}")
