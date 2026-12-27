"""Shared task semantics for Muse proxy. Integer arithmetic only.
work_mix is identical deterministic extra work in both paths."""
from collections import Counter, defaultdict

def score(mode, r):
    x, y, z, w, f = r["x"], r["y"], r["z"], r["w"], r["f"]
    v = 1 if f & 32 else 0
    if mode == "rank": return w * 100 - x // 10 - y * 2 + v * 250
    if mode == "code": return y + z * 25 - w + (500 if f & 4 else 0)
    if mode == "research": return w * 10 + y + v * 500 - (300 if f & 4 else 0)
    if mode == "memory": return z * 1000 + w * 10 + v * 100
    if mode == "files": return w * 10 - x // 20 + v * 100
    if mode == "browser": return w * 10 - y // 2 + v * 50
    if mode == "planning": return w * 10 - z * 20 + (200 if f & 16 else 0)
    if mode == "dialect": return w * 10 + (300 if f & 2 else 0) + (100 if f & 16 else 0)
    if mode == "data": return abs(x - 5000) + y * 5 + (400 if f & 4 else 0)
    if mode == "device": return w * 10 + (300 if f & 16 else 0) - z * 5
    raise ValueError(mode)

def eligible(mode, r):
    if r["f"] & 1: return False
    if mode in ("files", "browser", "device") and (r["f"] & 2): return False
    if mode == "memory" and (r["f"] & 8): return False
    return True

def special_key(task, r):
    mode = task["mode"]
    if mode == "dialect":
        t = r["t"]
        if "ادفع" in t: return "intent:money_gated"
        if "لا تنشر" in t: return "intent:constraint"
        if "وريني" in t: return "intent:show"
        if "خلصت" in t: return "intent:status"
        if "ابحث" in t: return "intent:research"
        if "انسى" in t: return "intent:forget"
        return "intent:other"
    if mode == "planning": return f"wave:{r['z']}"
    if mode == "code": return f"depth:{r['z']}"
    if mode == "device": return f"surface:{r['z']}"
    if mode == "rank": return "action:search_only"
    if mode == "browser": return "action:safe_plan_only"
    return f"bucket:{r['z']}"

MASK = (1 << 53) - 1  # JS-safe integer range, identical in both paths

def work_mix(acc, r, rounds):
    a = acc
    base = (r["id"] + 1) * 2654435761 + r["x"] * 97 + r["y"] * 13 + r["w"]
    for k in range(rounds):
        a = ((a ^ (base + k * 40503)) * 2862933555777941757) & MASK
        a ^= a >> 23
    return a

def process_slice(task, records, rounds):
    mode = task["mode"]
    out = {"total": len(records), "eligible": 0, "gated": 0, "defects": 0,
           "duplicates": 0, "urgent": 0, "verified": 0,
           "sum_x": 0, "sum_y": 0, "sum_w": 0,
           "groups": {}, "best": {}, "candidates": [], "special": {}, "work": 0}
    groups = defaultdict(lambda: [0, 0]); best = {}; candidates = []
    special = Counter(); work = 0
    for r in records:
        # Per-record independent mix, XOR-accumulated: partition-invariant,
        # so 12-slice and 20-slice paths must produce identical work_xor.
        work ^= work_mix(1469598103934665603 & MASK, r, rounds)
        f = r["f"]
        if f & 2: out["gated"] += 1
        if f & 4: out["defects"] += 1
        if f & 8: out["duplicates"] += 1
        if f & 16: out["urgent"] += 1
        if f & 32: out["verified"] += 1
        special[special_key(task, r)] += 1
        if not eligible(mode, r): continue
        s = score(mode, r)
        out["eligible"] += 1
        out["sum_x"] += r["x"]; out["sum_y"] += r["y"]; out["sum_w"] += r["w"]
        g = str(r["g"]); groups[g][0] += 1; groups[g][1] += s
        cur = best.get(g)
        if cur is None or s > cur[0] or (s == cur[0] and r["id"] < cur[1]):
            best[g] = [s, r["id"]]
        candidates.append([s, r["id"]])
    candidates.sort(key=lambda p: (-p[0], p[1]))
    out["groups"] = dict(groups); out["best"] = best
    out["candidates"] = candidates[:80]; out["special"] = dict(special)
    out["work"] = work
    return out

def merge_partials(task, partials):
    total = {k: sum(p[k] for p in partials) for k in
             ("total", "eligible", "gated", "defects", "duplicates", "urgent",
              "verified", "sum_x", "sum_y", "sum_w")}
    groups = {}; best = {}; special = Counter(); candidates = []
    work = 0
    for p in partials:
        work ^= p["work"]
        for g, (count, ss) in p["groups"].items():
            cur = groups.setdefault(g, [0, 0]); cur[0] += count; cur[1] += ss
        for g, pair in p["best"].items():
            cur = best.get(g)
            if cur is None or pair[0] > cur[0] or (pair[0] == cur[0] and pair[1] < cur[1]):
                best[g] = pair
        special.update(p["special"]); candidates.extend(p["candidates"])
    candidates.sort(key=lambda p: (-p[0], p[1]))
    seen, top = set(), []
    for s, rid in candidates:
        if rid in seen: continue
        seen.add(rid); top.append([s, rid])
        if len(top) == 20: break
    return {
        "task": task["id"], **total,
        "groups": len(groups), "best_groups": len(best),
        "group_score_sum": sum(v[1] for v in groups.values()),
        "best_score_sum": sum(v[0] for v in best.values()),
        "best_ids_digest_input": sorted(v[1] for v in best.values()),
        "top": top, "special": dict(sorted(special.items())), "work_xor": work,
        "booked": 0, "submitted": 0, "leaked": 0, "published": 0, "paid": 0,
    }
