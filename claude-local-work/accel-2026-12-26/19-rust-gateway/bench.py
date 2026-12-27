#!/usr/bin/env python3
"""Old method vs original Rust routing gateway, same stream/seed/language.
Declared simulation weights for cost; real measured decision+ingest-proxy time.
No tokens, no money, no external code."""
import json, os, resource, statistics, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
BIN = os.path.join(HERE, "target/release/mute-gateway")
ENV = dict(os.environ, PATH=os.path.expanduser("~/.cargo/bin") + ":" + os.environ["PATH"])
N = 100_000
REPS = 5

subprocess.run(["cargo", "build", "--release", "--offline"], cwd=HERE, env=ENV, check=True,
               capture_output=True)
test = subprocess.run(["cargo", "test", "--offline"], cwd=HERE, env=ENV,
                      capture_output=True, text=True)
tests_ok = test.returncode == 0
print("cargo test ok:", tests_ok)

WRAPPER = ("import subprocess,resource,sys;"
           "out=subprocess.run(sys.argv[1:],capture_output=True,text=True).stdout;"
           "print(out.strip());"
           "print(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss)")

def run(mode):
    p = subprocess.run([sys.executable, "-c", WRAPPER, BIN, mode, str(N), "42"],
                       capture_output=True, text=True)
    lines = p.stdout.strip().splitlines()
    return json.loads(lines[0]), int(lines[1])

results = {"old": [], "gateway": []}
for rep in range(REPS):
    for mode in (["old", "gateway"] if rep % 2 == 0 else ["gateway", "old"]):
        r, rss = run(mode)
        r["rss_kb"] = rss
        results[mode].append(r)

def med(mode, key):
    return statistics.median(r[key] for r in results[mode])

checksums = {r["checksum"] for v in results.values() for r in v}
summary = {
    "n": N, "reps": REPS, "tests_ok": tests_ok,
    "same_stream_checksum": len(checksums) == 1,
    "old": {k: med("old", k) for k in results["old"][0] if k not in ("mode",)},
    "gateway": {k: med("gateway", k) for k in results["gateway"][0] if k not in ("mode",)},
}
# tiers are lists; median per element
for mode in ("old", "gateway"):
    summary[mode]["tiers"] = [statistics.median(r["tiers"][i] for r in results[mode]) for i in range(4)]
    summary[mode]["elapsed_range_ms"] = [min(r["elapsed_ms"] for r in results[mode]),
                                         max(r["elapsed_ms"] for r in results[mode])]
with open(os.path.join(HERE, "results.json"), "w") as f:
    json.dump({"summary": summary, "raw": results}, f, indent=1)
print(json.dumps(summary, indent=1))
