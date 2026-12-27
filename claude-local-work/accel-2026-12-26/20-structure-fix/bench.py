#!/usr/bin/env python3
"""Before/after structure-fix bench: same 100k-task stream, 5 alternating reps."""
import json, os, statistics, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ENV = dict(os.environ, PATH=os.path.expanduser("~/.cargo/bin:") + os.environ["PATH"])

subprocess.run(["cargo", "test", "--offline", "-q"], cwd=HERE, env=ENV, check=True)
subprocess.run(["cargo", "build", "--release", "--offline", "-q"], cwd=HERE, env=ENV, check=True)
BIN = os.path.join(HERE, "target/release/structure-fix")

runs = {"before": [], "after": []}
for rep in range(5):
    order = ["before", "after"] if rep % 2 == 0 else ["after", "before"]
    for mode in order:
        out = subprocess.run([BIN, mode, "100000", "42"], capture_output=True, text=True, check=True)
        runs[mode].append(json.loads(out.stdout))

def med(mode, key):
    return statistics.median(r[key] for r in runs[mode])

summary = {}
for mode in runs:
    r0 = runs[mode][0]
    summary[mode] = {
        "elapsed_ms_median": med(mode, "elapsed_ms"),
        "rss_kb_median": med(mode, "rss_kb"),
        **{k: r0[k] for k in ("checksum", "success", "failure", "interventions",
           "internal_reviews", "retries", "gated", "gate_bypass", "cache_hits",
           "cache_entries", "over_routed", "context_bytes", "cost_units",
           "interactive", "oneshot", "tiers")},
    }
assert summary["before"]["checksum"] == summary["after"]["checksum"], "stream mismatch"

b, a = summary["before"], summary["after"]
def idx(key):  # before=100
    return round(100.0 * a[key] / b[key], 1) if b[key] else None

summary["index_after_before100"] = {
    k: idx(k) for k in ("elapsed_ms_median", "rss_kb_median", "interventions",
                        "context_bytes", "cost_units", "over_routed")
}
with open(os.path.join(HERE, "results.json"), "w") as f:
    json.dump({"runs": runs, "summary": summary}, f, indent=1)
print(json.dumps(summary, indent=1))
