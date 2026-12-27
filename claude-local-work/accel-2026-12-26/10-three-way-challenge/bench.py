#!/usr/bin/env python3
"""Three-way challenge bench: Muse proxy vs current Mute slice.
Instinct is documented as pending; no result is invented for it."""
import hashlib, json, os, platform, resource, statistics, subprocess, sys, tempfile, time
from pathlib import Path
from tasks import generate, canonical_bytes
from verifier import verify

ROOT = Path(__file__).resolve().parent
REPS = 7
PATHS = {
    "muse_proxy": [sys.executable, str(ROOT / "muse_path.py")],
    "mute_current_slice": ["node", str(ROOT / "mute_path.mjs")],
}

def run_one(cmd):
    # Wrapper mode: isolate RUSAGE_CHILDREN to this one child.
    t0 = time.perf_counter()
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=ROOT)
    wall = time.perf_counter() - t0
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    meta = {
        "wall_s": wall, "cpu_s": usage.ru_utime + usage.ru_stime,
        "rss_kb": usage.ru_maxrss, "stdout_bytes": len(proc.stdout),
        "returncode": proc.returncode, "stderr": proc.stderr.decode(errors="replace")[-2000:],
    }
    sys.stdout.buffer.write(proc.stdout)
    sys.stderr.write(json.dumps(meta) + "\n")
    return proc.returncode

def invoke(path, input_path):
    cmd = [sys.executable, str(ROOT / "bench.py"), "--run-one", *PATHS[path], str(input_path)]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=ROOT)
    if proc.returncode != 0:
        raise RuntimeError(f"{path} failed: {proc.stderr.decode(errors='replace')}")
    meta = json.loads(proc.stderr.decode().strip().splitlines()[-1])
    return meta, json.loads(proc.stdout)

def median(xs): return statistics.median(xs)

def main():
    if len(sys.argv) > 1 and sys.argv[1] == "--run-one":
        return run_one(sys.argv[2:])
    data = generate()
    raw = canonical_bytes(data)
    with tempfile.NamedTemporaryFile("wb", suffix=".json", delete=False) as fh:
        fh.write(raw); input_path = fh.name
    try:
        # One warm-up per path, excluded from results.
        for path in PATHS: invoke(path, input_path)
        runs = {p: [] for p in PATHS}
        outputs = {}
        all_outputs = {p: [] for p in PATHS}
        for rep in range(REPS):
            order = list(PATHS) if rep % 2 == 0 else list(reversed(PATHS))
            for path in order:
                meta, output = invoke(path, input_path)
                check = verify(data, output)
                runs[path].append({**meta, "verified": check["pass"],
                                   "internal_elapsed_s": output["elapsed_s"]})
                outputs[path] = output
                all_outputs[path].append(output)
        summary = {}
        for path, rs in runs.items():
            out = outputs[path]
            summary[path] = {
                "wall_median_s": median([r["wall_s"] for r in rs]),
                "wall_min_s": min(r["wall_s"] for r in rs),
                "wall_max_s": max(r["wall_s"] for r in rs),
                "cpu_median_s": median([r["cpu_s"] for r in rs]),
                "rss_median_kb": median([r["rss_kb"] for r in rs]),
                "stdout_median_bytes": median([r["stdout_bytes"] for r in rs]),
                "verified_runs": f"{sum(r['verified'] for r in rs)}/{REPS}",
                "slices_total": out["totals"]["slices"],
                "context_proxy_bytes": out["totals"]["context_proxy_bytes"],
                "success_tasks": out["totals"]["success"],
                "per_task": [{
                    "task": t["task"],
                    "elapsed_median_s": median([o["tasks"][i]["elapsed_s"] for o in all_outputs[path]]),
                    "slices": t["slices"],
                    "workers": t["workers"], "context_proxy_bytes": t["context_proxy_bytes"],
                    "eligible": t["result"]["eligible"], "total": t["result"]["total"],
                    "gated": t["result"]["gated"], "defects": t["result"]["defects"],
                    "digest": t["result"]["digest"],
                } for i, t in enumerate(out["tasks"])],
            }
        results = {
            "challenge": "Muse vs Instinct vs Mute — ten large synthetic tasks",
            "date": "2026-12-26", "reps": REPS, "warmups_excluded": 1,
            "environment": {"platform": platform.platform(), "python": platform.python_version(),
                            "node": subprocess.check_output(["node", "--version"], text=True).strip()},
            "input": {"tasks": len(data["tasks"]),
                      "records": sum(len(t["records"]) for t in data["tasks"]),
                      "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
                      "seed": data["seed"]},
            "paths": summary,
            "instinct": {"status": "pending", "result": None,
                         "required": "same input seed/spec, per-task elapsed/slices/context bytes/cost model_usage if available/RSS/output/success digest/defects"},
            "cost": {"status": "unavailable", "reason": "no LLM/API called in either executed path; token/money cost not invented"},
            "verification": {p: verify(data, outputs[p]) for p in PATHS},
        }
        (ROOT / "results.json").write_bytes(canonical_bytes(results) + b"\n")
        print(json.dumps({"input": results["input"],
                          "muse_wall": summary["muse_proxy"]["wall_median_s"],
                          "mute_wall": summary["mute_current_slice"]["wall_median_s"],
                          "muse_verified": summary["muse_proxy"]["verified_runs"],
                          "mute_verified": summary["mute_current_slice"]["verified_runs"]}, ensure_ascii=False))
    finally:
        os.unlink(input_path)
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
