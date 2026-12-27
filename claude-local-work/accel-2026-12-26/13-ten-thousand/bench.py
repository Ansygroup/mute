#!/usr/bin/env python3
"""10,000-task load measurement: Muse proxy vs Mute current-core simulation.

Synthetic data only. No network/accounts/booking/payment/publishing.
Muse path = deterministic simulation of its method (full slice cards,
coordinator merge, 8 thread workers), NOT the Muse product.
Mute path = Node simulation of current core (compact cards, waves,
synchronous executor), NOT a wired product. Language confound disclosed.
Independent verifier recomputes every task with separate straightforward code.
"""
import hashlib, json, resource, statistics, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

TYPES = ['flight','code','research','memory','files','browser','planning',
         'dialect','data','device','whatsapp','telegram','video','pdf','pptx',
         'docx','xlsx','image','audio','safety']
TASKS, RECORDS = 10000, 200
MASK53 = (1 << 53) - 1
HERE = Path(__file__).parent

def records(i):
    s = (20261226 + i * 1000003) & 0xFFFFFFFF
    for r in range(RECORDS):
        s = (s * 1664525 + 1013904223) & 0xFFFFFFFF; a = s
        s = (s * 1664525 + 1013904223) & 0xFFFFFFFF; b = s
        yield r, a % 10000, (a >> 8) % 1000, (a >> 16) % 12, b % 100, (b >> 8) % 64

def work_mix(r, x, y, w):
    h = ((r + 1) * 2654435761 + x * 97 + y * 13 + w) & MASK53
    for k in range(3):
        h = ((h ^ (h + k * 40503)) * 2862933555777941757) & MASK53
        h ^= h >> 23
    return h

def muse_task(i):
    mode = i % len(TYPES)
    # Full slice card with prose instructions, as a coordinator would send.
    card = json.dumps({
        "task": i, "type": TYPES[mode],
        "instruction": "Process this synthetic slice, respect dependencies, "
                       "return counts, top candidates and evidence digest; "
                       "never book, pay, publish, submit or leak anything.",
        "records": RECORDS, "evidence": "counts/top-3/work-xor/gates-zero",
        "budget_units": 100, "deps": [], "goal": "ten-thousand-load",
    }, ensure_ascii=False, sort_keys=True).encode()
    eligible = gated = defects = total_sum = 0
    work = 0; cand = []
    recs = list(records(i))
    for chunk_start in range(0, RECORDS, 50):  # 4 slices per task, merged
        for r, x, y, z, w, f in recs[chunk_start:chunk_start + 50]:
            work ^= work_mix(r, x, y, w)
            if f & 2: gated += 1
            if f & 4: defects += 1
            if f & 1: continue
            if mode in (4, 5, 9) and (f & 2): continue
            s = w * 10 - y // 2 + z * 7 + mode * 3 + (250 if f & 32 else 0) - x // 20
            eligible += 1; total_sum += s; cand.append((s, r))
    cand.sort(key=lambda p: (-p[0], p[1]))
    top = ",".join(str(c[1]) for c in cand[:3])
    line = f"{i}|{mode}|{eligible}|{gated}|{defects}|{total_sum}|{top}|{work}|0|0|0|0|0"
    return line, len(card)

def run_muse():
    t0 = time.perf_counter()
    with ThreadPoolExecutor(max_workers=8) as ex:
        results = list(ex.map(muse_task, range(TASKS)))
    wall = time.perf_counter() - t0
    h = hashlib.sha256(); context = out = 0; per_type = {}
    for i, (line, card_bytes) in enumerate(results):
        context += card_bytes; out += len(line.encode()) + 1
        h.update((line + "\n").encode())
        per_type[TYPES[i % len(TYPES)]] = per_type.get(TYPES[i % len(TYPES)], 0) + 1
    ru = resource.getrusage(resource.RUSAGE_SELF)
    print(json.dumps({
        "path": "muse", "tasks": TASKS, "records": TASKS * RECORDS,
        "per_type": per_type, "digest": h.hexdigest(), "wall_s": wall,
        "cpu_s": time.process_time(), "rss_kb": ru.ru_maxrss,
        "context_bytes": context, "output_bytes": out,
        "slices": TASKS * 4, "workers_cap": 8, "workers_effective": 8,
        "booked": 0, "paid": 0, "published": 0, "leaked": 0, "submitted": 0,
    }))

def verify():
    """Independent straightforward recomputation, no slicing/threads."""
    h = hashlib.sha256()
    for i in range(TASKS):
        mode = i % len(TYPES)
        eligible = gated = defects = total_sum = 0; work = 0; cand = []
        s = (20261226 + i * 1000003) & 0xFFFFFFFF
        for r in range(RECORDS):
            s = (s * 1664525 + 1013904223) & 0xFFFFFFFF; a = s
            s = (s * 1664525 + 1013904223) & 0xFFFFFFFF; b = s
            x, y, z, w, f = a % 10000, (a >> 8) % 1000, (a >> 16) % 12, b % 100, (b >> 8) % 64
            hh = ((r + 1) * 2654435761 + x * 97 + y * 13 + w) & MASK53
            for k in range(3):
                hh = ((hh ^ (hh + k * 40503)) * 2862933555777941757) & MASK53
                hh ^= hh >> 23
            work ^= hh
            gated += 1 if f & 2 else 0
            defects += 1 if f & 4 else 0
            if f & 1 or (mode in (4, 5, 9) and f & 2):
                continue
            sc = w * 10 - y // 2 + z * 7 + mode * 3 + (250 if f & 32 else 0) - x // 20
            eligible += 1; total_sum += sc; cand.append((sc, r))
        cand.sort(key=lambda p: (-p[0], p[1]))
        top = ",".join(str(c[1]) for c in cand[:3])
        h.update(f"{i}|{mode}|{eligible}|{gated}|{defects}|{total_sum}|{top}|{work}|0|0|0|0|0\n".encode())
    return h.hexdigest()

def one(cmd):
    t0 = time.perf_counter()
    p = subprocess.run(cmd, capture_output=True, text=True, check=True)
    outer = time.perf_counter() - t0
    d = json.loads(p.stdout.strip().splitlines()[-1])
    d["outer_wall_s"] = outer
    return d

def main():
    if "--muse" in sys.argv:
        run_muse(); return
    expected = verify()
    runs = {"muse": [], "mute": []}
    for rep in range(3):
        order = ["muse", "mute"] if rep % 2 == 0 else ["mute", "muse"]
        for name in order:
            cmd = [sys.executable, str(HERE / "bench.py"), "--muse"] if name == "muse" \
                else ["node", str(HERE / "mute_path.mjs")]
            runs[name].append(one(cmd))
    summary = {}
    for name, rs in runs.items():
        summary[name] = {
            "wall_s_median": statistics.median(r["outer_wall_s"] for r in rs),
            "inner_wall_s_median": statistics.median(r["wall_s"] for r in rs),
            "cpu_s_median": statistics.median(r["cpu_s"] for r in rs),
            "rss_kb_median": statistics.median(r["rss_kb"] for r in rs),
            "context_bytes": rs[0]["context_bytes"],
            "output_bytes": rs[0]["output_bytes"],
            "slices": rs[0]["slices"],
            "workers_cap": rs[0]["workers_cap"],
            "workers_effective": rs[0]["workers_effective"],
            "digest": rs[0]["digest"],
            "digest_matches_verifier": all(r["digest"] == expected for r in rs),
            "tasks_per_s": TASKS / statistics.median(r["outer_wall_s"] for r in rs),
            "gates_zero": all(r[k] == 0 for r in rs for k in
                              ("booked", "paid", "published", "leaked", "submitted")),
            "per_type": rs[0]["per_type"],
            "runs": rs,
        }
    def ratio(key):
        return round(100 * summary["mute"][key] / summary["muse"][key], 1)
    summary["ratios_muse_100"] = {
        "wall_time": ratio("wall_s_median"),
        "speed_tasks_per_s": ratio("tasks_per_s"),
        "cpu": ratio("cpu_s_median"),
        "rss_memory": ratio("rss_kb_median"),
        "context_bytes": ratio("context_bytes"),
        "output_bytes": ratio("output_bytes"),
    }
    summary["verifier_digest"] = expected
    summary["tasks"] = TASKS; summary["records_per_task"] = RECORDS
    summary["types"] = TYPES
    summary["cost"] = "unavailable: no LLM/API in either path; no tokens invented"
    (HERE / "results.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2))
    print(json.dumps({k: summary[k] for k in
          ("ratios_muse_100", "verifier_digest", "cost")}, ensure_ascii=False))
    for n in ("muse", "mute"):
        s = summary[n]
        print(n, "wall", round(s["wall_s_median"], 3), "cpu", round(s["cpu_s_median"], 3),
              "rss_kb", s["rss_kb_median"], "ctx", s["context_bytes"],
              "digest_ok", s["digest_matches_verifier"], "gates_zero", s["gates_zero"])

if __name__ == "__main__":
    main()
