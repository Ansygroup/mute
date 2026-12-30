#!/usr/bin/env python3
"""Resident Blood pipeline vs spawn-per-decision: synthetic integration + latency.

Runs against the self-contained copy in this folder (zero-pipeline +
siblings). No network, no secrets, synthetic texts only.
Writes bench_resident_vs_spawn.json beside this file.
"""
import json
import os
import statistics
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "zero-pipeline"))
sys.path.insert(0, os.path.join(HERE, "zero-blood-core"))
sys.path.insert(0, os.path.join(HERE, "zero-blood-resident"))

from zero_pipeline import ZeroPipeline          # noqa: E402
from blood_adapter import blood_hint            # noqa: E402  (spawn lane)
import zero_blood_shell                         # noqa: E402  (spawn shell)
from resident_shell import ResidentBlood, fallback_decide  # noqa: E402

TEXTS = [
    "fix the code bug in this function",
    "corrige el código por favor",
    "修复这段代码",
    "исправь этот код",
    "صلح الكود من فضلك",
    "create an image of the product",
    "search the latest research and compare",
    "hello, how are you today",
]


def stats_ms(samples):
    s = sorted(samples)
    def pct(p):
        return s[min(len(s) - 1, int(p / 100.0 * len(s)))]
    return {"n": len(s), "p50_ms": round(statistics.median(s), 4),
            "p95_ms": round(pct(95), 4), "p99_ms": round(pct(99), 4),
            "min_ms": round(s[0], 4), "max_ms": round(s[-1], 4),
            "mean_ms": round(statistics.fmean(s), 4)}


def timed(fn, n, warmup=20):
    for i in range(warmup):
        fn(i)
    out = []
    for i in range(n):
        t0 = time.perf_counter()
        fn(i)
        out.append((time.perf_counter() - t0) * 1000.0)
    return out


def req(i):
    return {"v": 1, "id": f"bench-{i}", "text": TEXTS[i % len(TEXTS)],
            "device": "laptop", "modality": "text", "kind": "decide"}


def integration_checks():
    checks = []
    def check(name, ok, detail=""):
        checks.append({"name": name, "ok": bool(ok), "detail": str(detail)})

    pipe = ZeroPipeline("iphone11_4gb")
    try:
        # Global hint: es/zh/ru applied via resident, same pid, seq grows.
        pids, seqs = set(), []
        for text, want in [("corrige el código por favor", "code"),
                           ("修复这段代码", "code"),
                           ("исправь этот код", "code"),
                           ("revisa la seguridad de la cuenta", "security")]:
            t = pipe.decide(text=text)
            b = t["blood_core"]
            check(f"resident applied {want} ({text[:12]}…)",
                  b["applied"] and b["engine"] == "blood-resident"
                  and b["derivative"] == want, b)
            check("scores<=1 and specialists<=2",
                  all(v <= 1.0 for v in b["merged_scores"].values())
                  and len(t["experts"]["specialists"]) <= 2,
                  t["experts"]["specialists"])
            pids.add(pipe.blood_pid)
            seqs.append(b["seq"])
        check("one resident pid, seq monotonic",
              len(pids) == 1 and seqs == sorted(seqs), (pids, seqs))

        t = pipe.decide(text="what is my password")
        check("password -> block, no provider/escalation/sync",
              t["blood_core"]["action"] == "block"
              and t["safety"]["provider_blocked"]
              and t["safety"]["escalation_blocked"]
              and t["safety"]["sync_blocked"]
              and not t["escalation"]["escalate_to_big_zero"], t["safety"])
        for text in ("pay for this now", "delete all the files"):
            t = pipe.decide(text=text)
            check(f"danger -> ask_confirm ({text[:14]}…)",
                  t["safety"]["needs_confirmation"]
                  and not t["escalation"]["escalate_to_big_zero"],
                  t["safety"])
        check("ack is first step", pipe.decide(text="fix the code")
              ["steps"][0]["step"] == "instant_ack")
    finally:
        pipe.close()

    # Missing binary: exact pre-Blood behaviour, flagged, no hang.
    t0 = time.perf_counter()
    missing = ZeroPipeline("iphone11_4gb",
                           blood_binary="/nonexistent/zero_blood_resident")
    try:
        t = missing.decide(text="fix the code bug")
        check("missing binary -> not applied, fallback flagged",
              not t["blood_core"]["applied"]
              and t["blood_core"]["engine"] == "fallback"
              and "fallback" in (t["blood_core"]["reason"] or ""),
              t["blood_core"])
    finally:
        missing.close()
    check("missing binary decide bounded <1s",
          time.perf_counter() - t0 < 1.0, round(time.perf_counter() - t0, 3))

    # Spawn adapter (PATCH lane) still works standalone.
    h = blood_hint("corrige el código por favor", device="laptop")
    check("spawn adapter hint applied (es)",
          h["applied"] and h["derivative"] == "code", h)
    return checks


def main():
    checks = integration_checks()
    failed = [c for c in checks if not c["ok"]]

    # --- Lane latency: resident warm vs spawn-per-decision vs fallback ---
    resident = ResidentBlood()
    try:
        resident.decide(req(0))  # spawn once
        lane_resident = timed(lambda i: resident.decide(req(i)), 2000)
        lane_stats = dict(resident.stats)
    finally:
        resident.close()
    lane_spawn_old = timed(
        lambda i: zero_blood_shell.decide(
            {"v": 1, "id": f"s-{i}", "text": TEXTS[i % len(TEXTS)],
             "device": "laptop"}), 300, warmup=10)
    lane_fallback = timed(lambda i: fallback_decide(req(i)), 2000)

    # Cold start: fresh resident -> first decision (spawn + first reply).
    cold = []
    for i in range(30):
        r = ResidentBlood()
        t0 = time.perf_counter()
        r.decide(req(i))
        cold.append((time.perf_counter() - t0) * 1000.0)
        r.close()

    # --- Full pipeline decide latency: resident vs spawn-adapter vs off ---
    pipes = {
        "pipeline_resident": ZeroPipeline("iphone11_4gb"),
        "pipeline_spawn_adapter": ZeroPipeline(
            "iphone11_4gb",
            blood_hint_fn=lambda text, device="unknown":
                blood_hint(text, device="laptop")),
        "pipeline_blood_off": ZeroPipeline("iphone11_4gb",
                                           blood_hint_fn=False),
    }
    pipe_samples, ack_samples, blood_samples = {}, {}, {}
    try:
        for name, pipe in pipes.items():
            n = 300 if "spawn" in name else 500
            totals, acks, bloods = [], [], []
            for i in range(20 + n):
                t0 = time.perf_counter()
                t = pipe.decide(text=TEXTS[i % len(TEXTS)])
                dt = (time.perf_counter() - t0) * 1000.0
                if i >= 20:
                    totals.append(dt)
                    acks.append(t["ack_latency_ms"])
                    bloods.append(t["blood_core"].get("took_ms") or 0.0)
            pipe_samples[name] = stats_ms(totals)
            ack_samples[name] = stats_ms(acks)
            blood_samples[name] = stats_ms(bloods)
        resident_pid = pipes["pipeline_resident"].blood_pid
        resident_pipe_stats = pipes["pipeline_resident"].blood_stats()
    finally:
        for pipe in pipes.values():
            pipe.close()

    result = {
        "when": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "machine": {"python": sys.version.split()[0],
                    "cpus": os.cpu_count(),
                    "note": "shared VM, synthetic texts, sequential calls"},
        "integration_checks": checks,
        "integration_passed": f"{len(checks) - len(failed)}/{len(checks)}",
        "lane_latency": {
            "resident_warm": stats_ms(lane_resident),
            "spawn_old_core_shell": stats_ms(lane_spawn_old),
            "python_fallback_in_process": stats_ms(lane_fallback),
            "resident_cold_first_decision": stats_ms(cold),
            "resident_stats": lane_stats,
        },
        "pipeline_decide_latency": pipe_samples,
        "pipeline_ack_latency": ack_samples,
        "pipeline_blood_took_ms": blood_samples,
        "pipeline_resident_pid_constant": resident_pid is not None,
        "pipeline_resident_stats": resident_pipe_stats,
    }
    lr, ls = (result["lane_latency"]["resident_warm"]["p50_ms"],
              result["lane_latency"]["spawn_old_core_shell"]["p50_ms"])
    pr, ps = (pipe_samples["pipeline_resident"]["p50_ms"],
              pipe_samples["pipeline_spawn_adapter"]["p50_ms"])
    result["speedup_p50"] = {
        "lane_resident_vs_spawn": round(ls / lr, 1) if lr else None,
        "pipeline_resident_vs_spawn": round(ps / pr, 1) if pr else None,
    }
    out = os.path.join(HERE, "bench_resident_vs_spawn.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(result, fh, ensure_ascii=False, indent=2)
    print(json.dumps({k: result[k] for k in
                      ("integration_passed", "lane_latency",
                       "pipeline_decide_latency", "pipeline_ack_latency",
                       "speedup_p50")}, ensure_ascii=False, indent=2))
    if failed:
        print("FAILED:", json.dumps(failed, ensure_ascii=False))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
