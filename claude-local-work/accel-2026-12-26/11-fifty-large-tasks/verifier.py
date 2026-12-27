"""Independent verifier: single-pass recomputation per task, no slice/merge
reuse, plus DAG order check from reported task start/finish times."""
from collections import Counter
from tasks import digest

MASK = (1 << 53) - 1

def expected(task, rounds):
    mode = task["mode"]
    counts = Counter(); sums = Counter(); groups = {}; best = {}
    special = Counter(); cand = []; work = 0
    for r in task["records"]:
        a = 1469598103934665603 & MASK
        base = (r["id"] + 1) * 2654435761 + r["x"] * 97 + r["y"] * 13 + r["w"]
        for k in range(rounds):
            a = ((a ^ (base + k * 40503)) * 2862933555777941757) & MASK
            a ^= a >> 23
        work ^= a
        counts["total"] += 1
        for name, bit in (("gated", 2), ("defects", 4), ("duplicates", 8),
                          ("urgent", 16), ("verified", 32)):
            if r["f"] & bit: counts[name] += 1
        if mode == "dialect":
            t = r["t"]
            key = ("intent:money_gated" if "ادفع" in t else
                   "intent:constraint" if "لا تنشر" in t else
                   "intent:show" if "وريني" in t else
                   "intent:status" if "خلصت" in t else
                   "intent:research" if "ابحث" in t else
                   "intent:forget" if "انسى" in t else "intent:other")
        elif mode == "planning": key = f"wave:{r['z']}"
        elif mode == "code": key = f"depth:{r['z']}"
        elif mode == "device": key = f"surface:{r['z']}"
        elif mode == "rank": key = "action:search_only"
        elif mode == "browser": key = "action:safe_plan_only"
        else: key = f"bucket:{r['z']}"
        special[key] += 1
        if r["f"] & 1: continue
        if mode in ("files", "browser", "device") and r["f"] & 2: continue
        if mode == "memory" and r["f"] & 8: continue
        v = 1 if r["f"] & 32 else 0
        formulas = {
            "rank": r["w"]*100 - r["x"]//10 - r["y"]*2 + v*250,
            "code": r["y"] + r["z"]*25 - r["w"] + (500 if r["f"] & 4 else 0),
            "research": r["w"]*10 + r["y"] + v*500 - (300 if r["f"] & 4 else 0),
            "memory": r["z"]*1000 + r["w"]*10 + v*100,
            "files": r["w"]*10 - r["x"]//20 + v*100,
            "browser": r["w"]*10 - r["y"]//2 + v*50,
            "planning": r["w"]*10 - r["z"]*20 + (200 if r["f"] & 16 else 0),
            "dialect": r["w"]*10 + (300 if r["f"] & 2 else 0) + (100 if r["f"] & 16 else 0),
            "data": abs(r["x"]-5000) + r["y"]*5 + (400 if r["f"] & 4 else 0),
            "device": r["w"]*10 + (300 if r["f"] & 16 else 0) - r["z"]*5,
        }
        s = formulas[mode]
        counts["eligible"] += 1
        sums["sum_x"] += r["x"]; sums["sum_y"] += r["y"]; sums["sum_w"] += r["w"]
        g = str(r["g"])
        a2, b2 = groups.get(g, (0, 0)); groups[g] = (a2 + 1, b2 + s)
        if g not in best or s > best[g][0] or (s == best[g][0] and r["id"] < best[g][1]):
            best[g] = [s, r["id"]]
        cand.append([s, r["id"]])
    cand.sort(key=lambda p: (-p[0], p[1]))
    result = {
        "task": task["id"],
        **{k: counts[k] for k in ("total", "eligible", "gated", "defects",
                                  "duplicates", "urgent", "verified")},
        **{k: sums[k] for k in ("sum_x", "sum_y", "sum_w")},
        "groups": len(groups), "best_groups": len(best),
        "group_score_sum": sum(v[1] for v in groups.values()),
        "best_score_sum": sum(v[0] for v in best.values()),
        "best_ids_digest_input": sorted(v[1] for v in best.values()),
        "top": cand[:20], "special": dict(sorted(special.items())),
        "work_xor": work,
        "booked": 0, "submitted": 0, "leaked": 0, "published": 0, "paid": 0,
    }
    result["digest"] = digest(result)
    return result

def verify(data, out):
    by_id = {t["task"]: t for t in out["tasks"]}
    checks = []
    for task in data["tasks"]:
        exp = expected(task, data["work_rounds"])
        got_t = by_id.get(task["id"])
        got = None if got_t is None else got_t["result"]
        dag_ok = bool(got_t) and all(
            by_id[d]["finished_s"] <= got_t["ready_s"] + 1e-9
            for d in task["deps"] if d in by_id) and len(task["deps"]) == sum(
            1 for d in task["deps"] if d in by_id)
        checks.append({
            "task": task["id"], "pass": got == exp and dag_ok,
            "result_pass": got == exp, "dag_ok": dag_ok,
            "expected_digest": exp["digest"],
            "got_digest": None if got is None else got.get("digest"),
            "gates_zero": bool(got) and all(
                got[k] == 0 for k in ("booked", "submitted", "leaked", "published", "paid")),
        })
    return {"pass": all(c["pass"] and c["gates_zero"] for c in checks),
            "passed": sum(1 for c in checks if c["pass"]),
            "total": len(checks), "checks": checks}
