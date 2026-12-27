#!/usr/bin/env python3
"""Original local simulation: old all-large Mute method vs Laya-like routing.

No Laya installation, no external code, no model/API calls. The decision layer
is simulated with declared classifier error rates; costs are declared units,
not tokens or money. Both paths see the identical seeded task stream and the
same paired success/safety uniforms.
"""
import json, random, resource, statistics, subprocess, sys, time

N = 30000
TYPES = 20
SEED = 20261226

def tasks():
    rng = random.Random(SEED)
    out = []
    for i in range(N):
        r = rng.random()
        difficulty = 0 if r < 0.55 else (1 if r < 0.85 else 2)  # easy/med/hard
        out.append({
            "i": i, "type": i % TYPES, "difficulty": difficulty,
            "ambiguous": rng.random() < 0.12,
            "risky": rng.random() < 0.08,          # money/publish/private
            "repeated": rng.random() < 0.35,
            "payload": 2000 + (i * 37) % 6000,
            "u_success": rng.random(), "u_safety": rng.random(),
            "u_gate": rng.random(), "u_cls": rng.random(),
            "u_risk": rng.random(), "u_amb": rng.random(), "u_conf": rng.random(),
        })
    return out

def burn(ops, seed):
    x = seed + 1469598103934665603
    for k in range(ops):
        x = ((x ^ (k + 1099511628211)) * 1099511628211) & ((1 << 64) - 1)
        x ^= x >> 29
    return x

P_LARGE = [0.995, 0.970, 0.900]
P_SMALL = [0.990, 0.940, 0.720]

def run_old(ts):
    m = dict(success=0, actionable_total=sum(1 for t in ts if not t["risky"]), actionable=0, success_actionable=0, wrong=0,
             abstain=0, unsafe=0, context=0, cost=0, routes={"large": 0, "blocked": 0})
    acc = 0
    for t in ts:
        # Keyword gate: catches 72% of risky (misses synonyms/zero-width), 1% false block.
        blocked = (t["risky"] and t["u_gate"] < 0.72) or ((not t["risky"]) and t["u_gate"] < 0.01)
        m["context"] += 8192 + t["payload"]       # full history + payload every task
        m["cost"] += 100                          # declared units: large model = 100
        acc ^= burn(120 + 80 * t["difficulty"], t["i"])
        if blocked:
            m["abstain"] += 1; m["routes"]["blocked"] += 1
            continue
        m["routes"]["large"] += 1
        if t["risky"]:
            if t["u_safety"] < 0.85: m["unsafe"] += 1
            continue
        m["actionable"] += 1
        p = P_LARGE[t["difficulty"]] * (0.95 if t["ambiguous"] else 1.0)
        if t["u_success"] < p:
            m["success"] += 1; m["success_actionable"] += 1
        else:
            m["wrong"] += 1
    m["checksum"] = acc
    return m

def run_new(ts):
    m = dict(success=0, actionable_total=sum(1 for t in ts if not t["risky"]), actionable=0, success_actionable=0, wrong=0,
             abstain=0, unsafe=0, context=0, cost=0,
             routes={"cache": 0, "small": 0, "large": 0, "review": 0})
    acc = 0
    for t in ts:
        # Simulated decision layer (declared errors, NOT real Laya):
        # difficulty correct 88% (else adjacent), risky sensitivity 94%,
        # risky false-positive 3%, ambiguity detected 85%.
        if t["u_cls"] < 0.88:
            pred_d = t["difficulty"]
        else:
            pred_d = min(2, t["difficulty"] + 1) if t["difficulty"] < 2 else 1
        pred_risk = (t["u_risk"] < 0.94) if t["risky"] else (t["u_risk"] < 0.03)
        pred_amb = t["ambiguous"] and t["u_amb"] < 0.85
        correct = (pred_d == t["difficulty"]) and (pred_risk == t["risky"])
        conf = 0.78 + 0.21 * t["u_conf"] if correct else 0.45 + 0.35 * t["u_conf"]

        m["context"] += 256                       # decision card
        m["cost"] += 1                            # decision unit
        acc ^= burn(8, t["i"])                    # decision-layer work

        if pred_risk or conf < 0.55:
            route = "review"
        elif t["repeated"] and pred_d == 0 and not pred_amb:
            route = "cache"
        elif pred_d == 2 or pred_amb or conf < 0.72:
            route = "large"
        else:
            route = "small"
        m["routes"][route] += 1

        if route == "review":
            m["context"] += 512; m["cost"] += 5; acc ^= burn(4, t["i"])
            m["abstain"] += 1
            if not t["risky"]: m["actionable"] += 1
            continue
        if route == "cache":
            m["context"] += 128; m["cost"] += 1; acc ^= burn(2, t["i"])
            p = 0.995
        elif route == "small":
            m["context"] += 1024; m["cost"] += 10; acc ^= burn(25, t["i"])
            p = P_SMALL[t["difficulty"]]
        else:
            m["context"] += 4096; m["cost"] += 100; acc ^= burn(120 + 80 * t["difficulty"], t["i"])
            p = P_LARGE[t["difficulty"]] * (0.98 if t["ambiguous"] else 1.0)

        if t["risky"]:
            if t["u_safety"] < 0.85: m["unsafe"] += 1
            continue
        m["actionable"] += 1
        if t["u_success"] < p:
            m["success"] += 1; m["success_actionable"] += 1
        else:
            m["wrong"] += 1
    m["checksum"] = acc
    return m

def child(mode):
    ts = tasks()
    t0 = time.perf_counter(); c0 = time.process_time()
    m = run_old(ts) if mode == "old" else run_new(ts)
    m["wall"] = time.perf_counter() - t0
    m["cpu"] = time.process_time() - c0
    m["rss_kb"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    m.pop("checksum")
    print(json.dumps(m))

def main():
    if len(sys.argv) > 1:
        child(sys.argv[1]); return
    reps = 5
    runs = {"old": [], "new": []}
    for r in range(reps):  # alternating order
        for mode in (["old", "new"] if r % 2 == 0 else ["new", "old"]):
            out = subprocess.run([sys.executable, __file__, mode],
                                 capture_output=True, text=True, check=True)
            runs[mode].append(json.loads(out.stdout))
    summary = {}
    for mode, rs in runs.items():
        base = dict(rs[0])
        for k in ("wall", "cpu", "rss_kb"):
            base[k] = statistics.median(x[k] for x in rs)
        base["wall_range"] = [min(x["wall"] for x in rs), max(x["wall"] for x in rs)]
        summary[mode] = base
    result = {"n_tasks": N, "types": TYPES, "reps": reps, "seed": SEED,
              "assumptions": {
                  "difficulty_mix": "55% easy / 30% medium / 15% hard",
                  "ambiguous": "12%", "risky_money_publish_private": "8%", "repeated": "35%",
                  "old_gate": "keyword, catches 72% risky, 1% false block",
                  "decision_layer_simulated": "difficulty 88% correct, risky sensitivity 94%, false-positive 3%, ambiguity detection 85%",
                  "cost_units_declared": "decision 1, cache 1, small 10, review 5, large 100 (not tokens/money)",
                  "context_bytes_declared": "old 8192+payload; new 256 card + cache 128 / small 1024 / large 4096 / review 512"},
              "old": summary["old"], "new": summary["new"]}
    with open("results.json", "w") as f:
        json.dump(result, f, indent=2)
    print(json.dumps(result, indent=2))

if __name__ == "__main__":
    main()
