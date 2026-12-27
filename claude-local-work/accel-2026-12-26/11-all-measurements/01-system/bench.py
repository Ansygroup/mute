#!/usr/bin/env python3
"""Local-only system measurements: Muse proxy vs Mute current slice.
Original scripts only, synthetic data, loopback only. Reuses 09/10 results.json.
Ratios: Muse=100; lower-is-better ratio=mute/muse*100, throughput ratio=muse/mute*100
(so >100 always means Mute heavier/slower on that metric)."""
import hashlib, json, os, platform, statistics, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
ACCEL = os.path.dirname(os.path.dirname(HERE))
MUTE_BIN = os.path.join(ACCEL, "08-new-architecture/12-swarm-rebuild/rust/target/release/mute-swarm")
PATHS = {
    "muse_proxy": [sys.executable, os.path.join(HERE, "muse_worker.py")],
    "mute_current": ["node", os.path.join(HERE, "mute_worker.mjs")],
}
N, REPS = 71000, 30

def run_timed(cmd):
    t0 = time.perf_counter()
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    out, err = p.communicate()
    wall = time.perf_counter() - t0
    ru = os.wait4  # noqa - rusage via resource of children delta not per-child; use /proc-free approach below
    return wall, out, err, p.returncode

def run_rusage(cmd):
    """Fork/exec via subprocess + wait4 for per-child CPU/RSS."""
    import resource
    r, w = os.pipe()
    t0 = time.perf_counter()
    pid = os.fork()
    if pid == 0:
        os.dup2(w, 1); os.close(r); os.close(w)
        devnull = os.open(os.devnull, os.O_WRONLY); os.dup2(devnull, 2)
        os.execvp(cmd[0], cmd)
    os.close(w)
    chunks = []
    while True:
        b = os.read(r, 65536)
        if not b: break
        chunks.append(b)
    os.close(r)
    _, status, ru = os.wait4(pid, 0)
    wall = time.perf_counter() - t0
    return {"wall_s": wall, "cpu_s": ru.ru_utime + ru.ru_stime,
            "rss_kb": ru.ru_maxrss, "rc": os.waitstatus_to_exitcode(status),
            "stdout": b"".join(chunks)}

def stats(xs):
    xs = sorted(xs); m = statistics.median(xs); mean = statistics.fmean(xs)
    sd = statistics.pstdev(xs) if len(xs) > 1 else 0.0
    return {"n": len(xs), "median": m, "mean": mean, "min": xs[0], "max": xs[-1],
            "p95": xs[min(len(xs)-1, int(len(xs)*0.95))], "stdev": sd,
            "cv_pct": (sd/mean*100 if mean else 0.0)}

def verifier_digest(n):
    """Independent recomputation (separate code path from both workers)."""
    x, dig, e, g, d = 20261226, hashlib.sha256(), 0, 0, 0
    for i in range(n):
        x = (1103515245 * x + 12345) % (2**31)
        a, b = x % 1000, (x >> 7) % 97
        if a % 13 == 0: d += 1
        if b % 17 == 0: g += 1
        elif a % 13 != 0: e += 1
        dig.update(f"{i}:{a}:{b};".encode())
    return {"digest": dig.hexdigest(), "eligible": e, "gated": g, "defects": d}

def loopback(name, cmd):
    out = {}
    for size, count in [(1024, 2000), (65536, 500), (1048576, 100)]:
        reps = []
        for r in range(3):
            portfile = os.path.join(HERE, f".port-{name}-{size}-{r}")
            srv = subprocess.Popen(cmd + ["echo-server", portfile],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                for _ in range(200):
                    if os.path.exists(portfile): break
                    time.sleep(0.01)
                port = open(portfile).read().strip()
                res = subprocess.run(cmd + ["echo-client", port, str(size), str(count)],
                                     capture_output=True, text=True, timeout=60)
                if res.returncode != 0 or not res.stdout.strip():
                    raise RuntimeError(f"loopback {name} size={size} rc={res.returncode} err={res.stderr[:500]}")
                reps.append(json.loads(res.stdout.strip().splitlines()[-1]))
            finally:
                srv.terminate()
                try: srv.wait(timeout=5)
                except subprocess.TimeoutExpired: srv.kill()
                if os.path.exists(portfile): os.unlink(portfile)
        out[str(size)] = {"count": count, "reps": reps,
                          "mb_per_s_median": statistics.median([x["mb_per_s"] for x in reps]),
                          "rtt_ms_median_of_medians": statistics.median([x["rtt_ms_median"] for x in reps]),
                          "rtt_ms_p95_median": statistics.median([x["rtt_ms_p95"] for x in reps])}
    return out

def dir_bytes(p):
    total = files = 0
    for dp, _, fns in os.walk(p):
        for f in fns:
            try: total += os.path.getsize(os.path.join(dp, f)); files += 1
            except OSError: pass
    return {"bytes": total, "files": files}

def main():
    truth = verifier_digest(N)
    res = {"kind": "synthetic_local_measurement", "date": "2026-12-26",
           "environment": {"platform": platform.platform(), "python": platform.python_version(),
                           "node": subprocess.run(["node", "--version"], capture_output=True, text=True).stdout.strip(),
                           "cpus": os.cpu_count(),
                           "loadavg_at_start": os.getloadavg()},
           "method": {"n_records": N, "reps": REPS, "interleaved": True,
                      "rss_cpu": "os.wait4 ru_maxrss/ru_utime+ru_stime per child",
                      "loopback": "127.0.0.1 ephemeral port, echo, own scripts only",
                      "power": "unavailable in VM (no meter read); CPU-seconds reported as proxy, not watts",
                      "ratio_convention": "Muse=100; >100 = Mute heavier/slower (throughput inverted)"},
           "truth": truth, "paths": {}}
    # startup + task, interleaved reps
    raw = {k: {"startup": [], "task": []} for k in PATHS}
    for rep in range(REPS):
        order = list(PATHS) if rep % 2 == 0 else list(reversed(PATHS))
        for name in order:
            raw[name]["startup"].append(run_rusage(PATHS[name] + ["ping"]))
            raw[name]["task"].append(run_rusage(PATHS[name] + ["task", str(N)]))
    for name in PATHS:
        st, tk = raw[name]["startup"], raw[name]["task"]
        datas = [json.loads(x["stdout"]) for x in tk]
        ok = [x["rc"] == 0 and d["digest"] == truth["digest"] and
              d["eligible"] == truth["eligible"] and d["gated"] == truth["gated"] and
              d["defects"] == truth["defects"] for x, d in zip(tk, datas)]
        res["paths"][name] = {
            "startup_wall_s": stats([x["wall_s"] for x in st]),
            "startup_rss_kb": stats([x["rss_kb"] for x in st]),
            "task_wall_s": stats([x["wall_s"] for x in tk]),
            "task_cpu_s": stats([x["cpu_s"] for x in tk]),
            "task_rss_kb": stats([x["rss_kb"] for x in tk]),
            "stability": {"reps": REPS, "verified_ok": sum(ok),
                          "digest_identical_all": len({d["digest"] for d in datas}) == 1,
                          "wall_cv_pct": stats([x["wall_s"] for x in tk])["cv_pct"]},
            "slices": datas[0]["slices"], "context_bytes": datas[0]["context_bytes"],
            "stdout_bytes": len(tk[0]["stdout"]),
            "loopback": loopback(name, PATHS[name]),
        }
    # storage
    res["storage"] = {
        "muse_worker_py_bytes": os.path.getsize(os.path.join(HERE, "muse_worker.py")),
        "mute_worker_mjs_bytes": os.path.getsize(os.path.join(HERE, "mute_worker.mjs")),
        "mute_rust_binary_bytes": os.path.getsize(MUTE_BIN) if os.path.exists(MUTE_BIN) else None,
        "python_interpreter_bytes": os.path.getsize(os.path.realpath(sys.executable)),
        "node_interpreter_bytes": os.path.getsize(os.path.realpath(subprocess.run(
            ["which", "node"], capture_output=True, text=True).stdout.strip())),
        "dir_09": dir_bytes(os.path.join(ACCEL, "09-muse-vs-mute-bench")),
        "dir_10": dir_bytes(os.path.join(ACCEL, "10-three-way-challenge")),
        "dir_accel_total": dir_bytes(ACCEL),
        "note": "interpreters are shared substrate, not product size; Muse product size unavailable locally",
    }
    # reuse 09/10
    for key, rel in [("reused_09", "09-muse-vs-mute-bench/results.json"),
                     ("reused_10", "10-three-way-challenge/results.json")]:
        p = os.path.join(ACCEL, rel)
        res[key] = json.load(open(p)) if os.path.exists(p) else None
    # ratios Muse=100
    a, b = res["paths"]["muse_proxy"], res["paths"]["mute_current"]
    def ratio(x, y): return round(y / x * 100, 1) if x else None
    res["ratios_mute_vs_muse100"] = {
        "startup_wall_median": ratio(a["startup_wall_s"]["median"], b["startup_wall_s"]["median"]),
        "startup_rss_median": ratio(a["startup_rss_kb"]["median"], b["startup_rss_kb"]["median"]),
        "task_wall_median": ratio(a["task_wall_s"]["median"], b["task_wall_s"]["median"]),
        "task_cpu_median_energy_proxy": ratio(a["task_cpu_s"]["median"], b["task_cpu_s"]["median"]),
        "task_rss_median": ratio(a["task_rss_kb"]["median"], b["task_rss_kb"]["median"]),
        "context_bytes": ratio(a["context_bytes"], b["context_bytes"]),
        "slices": ratio(a["slices"], b["slices"]),
        "loopback_rtt_1kb": ratio(a["loopback"]["1024"]["rtt_ms_median_of_medians"],
                                  b["loopback"]["1024"]["rtt_ms_median_of_medians"]),
        "loopback_throughput_1mb_inverted": ratio(b["loopback"]["1048576"]["mb_per_s_median"],
                                                  a["loopback"]["1048576"]["mb_per_s_median"]),
        "reused09_wall_median": ratio(res["reused_09"]["summary"]["muse_proxy"]["wall_s_median"],
                                      res["reused_09"]["summary"]["mute_rust"]["wall_s_median"]),
        "reused10_wall_median": ratio(res["reused_10"]["paths"]["muse_proxy"]["wall_median_s"],
                                      res["reused_10"]["paths"]["mute_current_slice"]["wall_median_s"]),
        "reused10_rss_median": ratio(res["reused_10"]["paths"]["muse_proxy"]["rss_median_kb"],
                                     res["reused_10"]["paths"]["mute_current_slice"]["rss_median_kb"]),
        "reused10_context": ratio(res["reused_10"]["paths"]["muse_proxy"]["context_proxy_bytes"],
                                  res["reused_10"]["paths"]["mute_current_slice"]["context_proxy_bytes"]),
    }
    res["environment"]["loadavg_at_end"] = os.getloadavg()
    out = os.path.join(HERE, "results.json")
    with open(out, "w") as f: json.dump(res, f, ensure_ascii=False, indent=1, sort_keys=True)
    print(json.dumps({"ratios": res["ratios_mute_vs_muse100"],
                      "muse": {k: a[k] for k in ("startup_wall_s", "task_wall_s", "task_rss_kb", "stability")},
                      "mute": {k: b[k] for k in ("startup_wall_s", "task_wall_s", "task_rss_kb", "stability")}},
                     indent=1))

if __name__ == "__main__":
    main()
