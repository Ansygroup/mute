#!/usr/bin/env python3
"""50 large long tasks load bench: Muse proxy vs current Mute slice.
Instinct pending (not invented). Synthetic data, independent verifier,
stress challenges + WhatsApp/Telegram simulation included."""
import hashlib, json, os, platform, resource, statistics, subprocess, sys, tempfile, time
from pathlib import Path
from tasks import generate, canonical_bytes
from verifier import verify

ROOT = Path(__file__).resolve().parent
REPS = 5
PATHS = {
    "muse_proxy": [sys.executable, str(ROOT / "muse_path.py")],
    "mute_current_slice": ["node", str(ROOT / "mute_path.mjs")],
}

def run_one(cmd):
    t0 = time.perf_counter()
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=ROOT)
    wall = time.perf_counter() - t0
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    meta = {"wall_s": wall, "cpu_s": usage.ru_utime + usage.ru_stime,
            "user_cpu_s": usage.ru_utime, "sys_cpu_s": usage.ru_stime,
            "rss_kb": usage.ru_maxrss, "stdout_bytes": len(proc.stdout),
            "returncode": proc.returncode,
            "stderr": proc.stderr.decode(errors="replace")[-2000:]}
    sys.stdout.buffer.write(proc.stdout)
    sys.stderr.write(json.dumps(meta) + "\n")
    return proc.returncode

def invoke(path, input_path):
    cmd = [sys.executable, str(ROOT / "bench.py"), "--run-one",
           *PATHS[path], str(input_path)]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=ROOT)
    if proc.returncode != 0:
        raise RuntimeError(f"{path} failed: {proc.stderr.decode(errors='replace')[-3000:]}")
    meta = json.loads(proc.stderr.decode().strip().splitlines()[-1])
    return meta, json.loads(proc.stdout)

def median(xs): return statistics.median(xs)
def p95(xs):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(0.95 * len(xs)))]

def run_json(cmd):
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=ROOT)
    if proc.returncode != 0:
        raise RuntimeError(f"{cmd} failed: {proc.stderr.decode(errors='replace')[-3000:]}")
    return json.loads(proc.stdout)

def main():
    if len(sys.argv) > 1 and sys.argv[1] == "--run-one":
        return run_one(sys.argv[2:])
    data = generate()
    raw = canonical_bytes(data)
    records = sum(len(t["records"]) for t in data["tasks"])
    with tempfile.NamedTemporaryFile("wb", suffix=".json", delete=False) as fh:
        fh.write(raw); input_path = fh.name
    try:
        for path in PATHS:  # warm-up excluded
            invoke(path, input_path)
        runs = {p: [] for p in PATHS}
        outputs = {}; all_outputs = {p: [] for p in PATHS}
        for rep in range(REPS):
            order = list(PATHS) if rep % 2 == 0 else list(reversed(PATHS))
            for path in order:
                meta, output = invoke(path, input_path)
                check = verify(data, output)
                runs[path].append({**meta, "verified": check["pass"],
                                   "verified_tasks": f"{check['passed']}/{check['total']}"})
                outputs[path] = output
                all_outputs[path].append(output)
        summary = {}
        for path, rs in runs.items():
            out = outputs[path]; tot = out["totals"]
            walls = [r["wall_s"] for r in rs]
            goal_makespan = {}
            for goal in data["goals"]:
                goal_makespan[goal] = median([
                    max(t["finished_s"] for t in o["tasks"] if t["goal"] == goal)
                    for o in all_outputs[path]])
            latencies = [t["finished_s"] - t["ready_s"] for t in out["tasks"]]
            waits = [t["queue_wait_s"] for t in out["tasks"]]
            summary[path] = {
                "wall_median_s": median(walls), "wall_min_s": min(walls),
                "wall_max_s": max(walls), "wall_p95_s": p95(walls),
                "cpu_median_s": median([r["cpu_s"] for r in rs]),
                "user_cpu_median_s": median([r["user_cpu_s"] for r in rs]),
                "sys_cpu_median_s": median([r["sys_cpu_s"] for r in rs]),
                "rss_median_kb": median([r["rss_kb"] for r in rs]),
                "rss_max_kb": max(r["rss_kb"] for r in rs),
                "stdout_median_bytes": median([r["stdout_bytes"] for r in rs]),
                "verified_runs": f"{sum(r['verified'] for r in rs)}/{REPS}",
                "verified_tasks_last": rs[-1]["verified_tasks"],
                "tasks": tot["tasks"], "slices": tot["slices"],
                "success_tasks": tot["success"],
                "context_proxy_bytes": tot["context_proxy_bytes"],
                "context_per_task_bytes": tot["context_proxy_bytes"] / tot["tasks"],
                "max_concurrent_slices": tot.get("max_concurrent_slices",
                                                 tot.get("max_concurrent_slices_nominal")),
                "avg_parallelism": tot.get("avg_parallelism",
                                           tot.get("avg_parallelism_effective")),
                "worker_cap": 8,
                "worker_utilisation_pct": 100 * tot.get(
                    "avg_parallelism", tot.get("avg_parallelism_effective", 0)) / 8,
                "slice_busy_total_s": tot["slice_busy_total_s"],
                "max_ready_queue_slices": tot["max_ready_queue_slices"],
                "mean_task_queue_wait_s": tot["mean_task_queue_wait_s"],
                "max_task_queue_wait_s": tot["max_task_queue_wait_s"],
                "mean_task_latency_s": tot["mean_task_latency_s"],
                "p95_task_latency_s": p95(latencies),
                "p95_task_queue_wait_s": p95(waits),
                "makespan_internal_s": tot["makespan_s"],
                "throughput_tasks_per_s": tot["tasks"] / median(walls),
                "throughput_records_per_s": records / median(walls),
                "goal_makespan_median_s": goal_makespan,
                "setup_s": out.get("setup_s"),
                "plan_waves": out.get("plan_waves"),
                "cards_total": out.get("cards_total"),
                "evidence_records": out.get("evidence_records"),
                "budget": out.get("budget"),
            }
        m = summary["muse_proxy"]; u = summary["mute_current_slice"]
        def ratio(key, invert=False):
            if m[key] in (0, None) or u[key] is None: return None
            return (100 * m[key] / u[key]) if invert else (100 * u[key] / m[key])
        # Index Muse=100. For wall/cpu/rss/context/queue: lower is better,
        # index shows Mute consumption vs Muse. Speed index: higher=faster.
        ratios = {
            "speed_index_mute_vs_muse100": ratio("wall_median_s", invert=True),
            "wall_consumption_index": ratio("wall_median_s"),
            "cpu_consumption_index": ratio("cpu_median_s"),
            "rss_consumption_index": ratio("rss_median_kb"),
            "context_consumption_index": ratio("context_proxy_bytes"),
            "stdout_consumption_index": ratio("stdout_median_bytes"),
            "avg_parallelism_index": ratio("avg_parallelism"),
            "mean_queue_wait_index": ratio("mean_task_queue_wait_s"),
            "mean_latency_index": ratio("mean_task_latency_s"),
            "throughput_index": ratio("throughput_tasks_per_s"),
        }
        stress = run_json(["node", str(ROOT / "stress.mjs")])
        subprocess.run([sys.executable, str(ROOT / "production.py")],
                       check=True, capture_output=True, cwd=ROOT)
        production = json.loads((ROOT / "production-results.json").read_text())
        channels = run_json(["node", str(ROOT / "channels.mjs")])
        results = {
            "challenge": "50 large long tasks, 5 goals x 10, DAG depth 5 width 10",
            "date": "2026-12-26", "reps": REPS, "warmups_excluded": 1,
            "environment": {
                "platform": platform.platform(),
                "python": platform.python_version(),
                "node": subprocess.check_output(["node", "--version"], text=True).strip(),
                "cpu_count": os.cpu_count(),
            },
            "input": {"goals": len(data["goals"]), "tasks": len(data["tasks"]),
                      "records": records, "bytes": len(raw),
                      "sha256": hashlib.sha256(raw).hexdigest(),
                      "seed": data["seed"], "work_rounds": data["work_rounds"],
                      "dag": "two interleaved chains per goal; depth 5; 10 tasks ready at t0; 40 blocked initially"},
            "paths": summary,
            "ratios_muse_equals_100": ratios,
            "instinct": {"status": "pending", "result": None,
                         "required": "same 50-task spec/seed, wall/cpu/rss/context/queue/parallelism/success digest/cost model_usage if available"},
            "cost": {"status": "unavailable",
                     "reason": "no LLM/API called in either executed path; token/money cost not invented. Resource cost proxies measured: cpu_s, rss_kb, context bytes, wall_s."},
            "unavailable_metrics": {
                "token_money_cost": "no LLM/API in either path; needs real model_usage from both",
                "energy_battery": "no power meter on this VM; cpu_s is the proxy",
                "network_bytes_real": "no network used; input/output bytes measured locally only",
                "real_whatsapp_telegram_delivery": "simulation with fake transport only; no account linked, nothing sent",
                "real_device_laptop": "not Ansy's laptop; this VM, 4 CPUs",
                "semantic_quality": "deterministic structured tasks; no judgement/translation quality scored",
                "live_flight_prices": "synthetic records; no live fares, no booking",
            },
            "verification": {p: {"pass": verify(data, outputs[p])["pass"],
                                 "passed": verify(data, outputs[p])["passed"],
                                 "total": verify(data, outputs[p])["total"]}
                             for p in PATHS},
            "stress_challenges": stress,
            "production_tasks": {k: production[k] for k in
                ("production_tasks", "jobs", "ok", "wall_s", "cpu_self_s",
                 "cpu_children_s", "rss_self_kb", "rss_children_kb",
                 "total_artifact_bytes", "by_kind", "limits")},
            "channels_simulation": {
                "simulation": channels["simulation"],
                "real_account_linked": channels["real_account_linked"],
                "real_message_sent": channels["real_message_sent"],
                "limit": channels["limit"],
                "passed": channels["passed"], "total": channels["total"],
                "checks": [{"channel": c["channel"], "name": c["name"],
                            "pass": c["pass"]} for c in channels["checks"]],
            },
        }
        (ROOT / "results.json").write_bytes(canonical_bytes(results) + b"\n")
        (ROOT / "stress-results.json").write_bytes(canonical_bytes(stress) + b"\n")
        (ROOT / "channels-results.json").write_bytes(canonical_bytes(channels) + b"\n")
        print(json.dumps({
            "input": results["input"],
            "muse_wall": m["wall_median_s"], "mute_wall": u["wall_median_s"],
            "muse_verified": m["verified_runs"], "mute_verified": u["verified_runs"],
            "ratios": ratios,
            "stress": f"{stress['passed']}/{stress['total']}",
            "production": f"{production['ok']}/{production['jobs']}",
            "channels": f"{channels['passed']}/{channels['total']}",
        }, ensure_ascii=False, indent=2))
    finally:
        os.unlink(input_path)
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
