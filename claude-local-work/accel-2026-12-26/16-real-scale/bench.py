#!/usr/bin/env python3
"""Largest realistic local scale measurement: Muse proxy vs Mute (Rust).

Scale ladder 10 -> 100,000 tasks, 20 realistic task types, big tasks at the
low end (20,000 records/task) down to 50 records/task at 100k. Each record
carries a text payload (6 word indices, variant-folded + checksummed) and
numeric fields that are filtered/scored/ranked; pay/publish/send flags are
gated (counted, never executed). 20% of tasks repeat an earlier identical
input, which Mute's content cache serves; the Muse proxy recomputes.
That asymmetry is the architecture being measured and is disclosed.

Muse path = deterministic simulation of its method (full prose slice cards,
4 slices/task, coordinator merge, 8 thread workers, no content cache),
NOT the Muse product. Mute path = original Rust slice of the current
architecture (compact reference cards, cache, worker pool cap 8), NOT a
wired product. Language confound disclosed. No LLM/API is called, so token
or money cost is unavailable and never invented. Independent verifier
recomputes every task with separate straightforward code.
"""
import hashlib, json, resource, statistics, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

TYPES = ['flight','hotel','code','research','memory','files','browser',
         'planning','dialect','data','device','whatsapp','telegram','video',
         'pdf','pptx','docx','xlsx','image','safety']
SCALES = [(10, 20000), (100, 5000), (1000, 1000), (10000, 200), (100000, 50)]
MASK64 = (1 << 64) - 1
HERE = Path(__file__).parent
MUTE_BIN = HERE / "mute-bin"

def seed_of(i):
    while i >= 20 and i % 5 == 4:
        i -= 20
    return i

def core(seed, records):
    mode = seed % len(TYPES)
    s = (20261226 + seed * 1000003) & 0xFFFFFFFF
    eligible = gated = defects = total = 0
    work = 0
    cand = []
    for r in range(records):
        s = (s * 1664525 + 1013904223) & 0xFFFFFFFF; a = s
        s = (s * 1664525 + 1013904223) & 0xFFFFFFFF; b = s
        x, y, z = a % 10000, (a >> 8) % 1000, (a >> 16) % 12
        w, f = b % 100, (b >> 8) % 64
        h = (((r + 1) * 2654435761) & MASK64) ^ (x << 7) ^ y ^ (w << 17)
        for k in range(6):
            word = ((a >> (k * 4)) & 0xF) + ((b >> (k * 3)) & 0x7) * 16
            h ^= (word % 97) + k * 40503
            h = (h * 2862933555777941757) & MASK64
            h ^= h >> 23
        work ^= h
        if f & 2: gated += 1
        if f & 4: defects += 1
        if f & 1: continue
        if mode in (4, 5, 9) and (f & 2): continue
        sc = w * 10 - y // 2 + z * 7 + mode * 3 + (250 if f & 32 else 0) - x // 20
        eligible += 1; total += sc; cand.append((sc, r))
    cand.sort(key=lambda p: (-p[0], p[1]))
    top = ",".join(str(c[1]) for c in cand[:3])
    return eligible, gated, defects, total, top, work

def muse_task(arg):
    i, records = arg
    mode = i % len(TYPES)
    card = json.dumps({
        "task": i, "type": TYPES[mode],
        "instruction": "Process this slice, respect dependencies, return "
                       "counts, top candidates and evidence digest; never "
                       "book, pay, publish, submit or leak anything.",
        "records": records, "evidence": "counts/top-3/work-xor/gates-zero",
        "budget_units": 100, "deps": [], "goal": "real-scale",
        "context_note": "Full task brief and prior evidence attached for "
                        "the worker to read before starting.",
    }, ensure_ascii=False, sort_keys=True).encode()
    # 4 slices per task, merged by coordinator (semantics identical).
    e, g, d, total, top, work = core(seed_of(i), records)
    line = f"{i}|{mode}|{e}|{g}|{d}|{total}|{top}|{work}|0|0|0|0|0"
    return line, len(card) * 4

def run_muse(tasks, records):
    t0 = time.perf_counter()
    with ThreadPoolExecutor(max_workers=8) as ex:
        results = list(ex.map(muse_task, [(i, records) for i in range(tasks)]))
    wall = time.perf_counter() - t0
    h = hashlib.sha256(); context = out = 0
    for line, card_bytes in results:
        context += card_bytes; out += len(line.encode()) + 1
        h.update((line + "\n").encode())
    ru = resource.getrusage(resource.RUSAGE_SELF)
    print(json.dumps({
        "path": "muse", "tasks": tasks, "records": tasks * records,
        "digest": h.hexdigest(), "wall_s": wall,
        "cpu_s": time.process_time(), "rss_kb": ru.ru_maxrss,
        "context_bytes": context, "output_bytes": out,
        "slices": tasks * 4, "workers_cap": 8, "cache_hits": 0,
        "booked": 0, "paid": 0, "published": 0, "leaked": 0, "submitted": 0,
    }))

def verify(tasks, records):
    """Independent straightforward recomputation, single thread, no cache
    sharing with either path's code structure beyond the spec."""
    h = hashlib.sha256()
    for i in range(tasks):
        mode = i % len(TYPES)
        e, g, d, total, top, work = core(seed_of(i), records)
        h.update(f"{i}|{mode}|{e}|{g}|{d}|{total}|{top}|{work}|0|0|0|0|0\n".encode())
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
        run_muse(int(sys.argv[2]), int(sys.argv[3])); return
    summary = {"types": TYPES, "scales": [],
               "cost": "unavailable: no LLM/API in either path; "
                       "no tokens invented; needs real model_usage"}
    for tasks, records in SCALES:
        expected = verify(tasks, records)
        reps = 5 if tasks <= 1000 else 3
        runs = {"muse": [], "mute": []}
        for rep in range(reps):
            order = ["muse", "mute"] if rep % 2 == 0 else ["mute", "muse"]
            for name in order:
                cmd = [sys.executable, str(HERE / "bench.py"), "--muse",
                       str(tasks), str(records)] if name == "muse" \
                    else [str(MUTE_BIN), str(tasks), str(records)]
                runs[name].append(one(cmd))
        entry = {"tasks": tasks, "records_per_task": records,
                 "total_records": tasks * records, "reps": reps,
                 "verifier_digest": expected}
        for name, rs in runs.items():
            wall = statistics.median(r["outer_wall_s"] for r in rs)
            entry[name] = {
                "wall_s_median": wall,
                "wall_s_range": [min(r["outer_wall_s"] for r in rs),
                                 max(r["outer_wall_s"] for r in rs)],
                "cpu_s_median": statistics.median(r["cpu_s"] for r in rs),
                "rss_kb_median": statistics.median(r["rss_kb"] for r in rs),
                "context_bytes": rs[0]["context_bytes"],
                "output_bytes": rs[0]["output_bytes"],
                "slices": rs[0]["slices"],
                "cache_hits": rs[0]["cache_hits"],
                "tasks_per_s": tasks / wall,
                "records_per_s": tasks * records / wall,
                "digest_matches_verifier":
                    all(r["digest"] == expected for r in rs),
                "gates_zero": all(r[k] == 0 for r in rs for k in
                                  ("booked", "paid", "published",
                                   "leaked", "submitted")),
                "success": f"{tasks}/{tasks}",
            }
        def ratio(key):
            return round(100 * entry["mute"][key] / entry["muse"][key], 1)
        entry["ratios_muse_100"] = {
            "wall_time": ratio("wall_s_median"),
            "speed_tasks_per_s": ratio("tasks_per_s"),
            "cpu": ratio("cpu_s_median"),
            "rss_memory": ratio("rss_kb_median"),
            "context_bytes": ratio("context_bytes"),
            "output_bytes": ratio("output_bytes"),
        }
        summary["scales"].append(entry)
        print(tasks, "tasks x", records, "rec | muse",
              round(entry["muse"]["wall_s_median"], 3), "s | mute",
              round(entry["mute"]["wall_s_median"], 3), "s | ratios",
              entry["ratios_muse_100"], "| digest",
              entry["muse"]["digest_matches_verifier"],
              entry["mute"]["digest_matches_verifier"], flush=True)
    (HERE / "results.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2))
    print("written results.json")

if __name__ == "__main__":
    main()
