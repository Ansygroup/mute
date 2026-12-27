#!/usr/bin/env python3
"""Before/after measurement for Swarm Rebuild evolution.

Synthetic deterministic dataset. Independent verifier: this script parses
declared+inferred dependencies itself, recomputes every expected artifact
and the canonical result hash, and checks topological validity of the
actual completion order. It never trusts the Rust binary's own claims.
"""
import hashlib, json, os, resource, shutil, statistics, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
BIN = os.path.join(HERE, "target/release/swarm-evolve")
DATA = os.path.join(HERE, "data")
GROUPS, PER = 60, 20  # 1200 files, chains of 20 -> width 60


def gen():
    if os.path.isdir(DATA):
        shutil.rmtree(DATA)
    bodies = {}
    for g in range(GROUPS):
        for i in range(PER):
            name = f"g{g:02}/f{g}_{i}.py"
            lines = []
            if i > 0:
                lines.append(f"import f{g}_{i-1}")
            if i == 10:  # declared cross-group dependency
                lines.append(f"# depends: g{(g+1)%GROUPS:02}/f{(g+1)%GROUPS}_0.py")
            for ln in range(38):
                lines.append(f"value_{g}_{i}_{ln} = {g*1000+i*10+ln}  # synthetic filler line")
            body = "\n".join(lines) + "\n"
            if i % 5 == 4 and i > 0:
                body = bodies[f"g{g:02}/f{g}_{i-1}.py"]  # exact duplicate -> cache
            bodies[name] = body
            p = os.path.join(DATA, name)
            os.makedirs(os.path.dirname(p), exist_ok=True)
            open(p, "w").write(body)
    return bodies


def ground_truth(bodies):
    """Independent dependency parse (declared + python import)."""
    stems = {}
    for n in bodies:
        stems.setdefault(os.path.basename(n).rsplit(".", 1)[0], []).append(n)
    deps = {}
    for name, body in bodies.items():
        d = set()
        for line in body.splitlines():
            t = line.strip()
            if t.startswith("# depends:"):
                tgt = t.split(":", 1)[1].strip()
                if tgt in bodies and tgt != name:
                    d.add(tgt)
            elif t.startswith("import "):
                stem = t.split()[1].rsplit(".", 1)[-1]
                v = stems.get(stem, [])
                if len(v) == 1 and v[0] != name:
                    d.add(v[0])
        deps[name] = d
    return deps


def expected_hash(bodies, done_names):
    buf = ""
    for name in sorted(done_names):
        body = bodies[name]
        sha12 = hashlib.sha256(body.encode()).hexdigest()[:12]
        rebuilt = "".join(l.rstrip() + "\n" for l in body.splitlines())
        buf += name + f"# rebuilt-from {name} sha12={sha12}\n{rebuilt}# end {name}\n"
    return hashlib.sha256(buf.encode()).hexdigest()


def verify(bodies, deps, out):
    order = out["order"]
    pos = {n: i for i, n in enumerate(order)}
    violations = sum(
        1 for n in order for d in deps[n] if d in pos and pos[d] > pos[n]
    )
    hash_ok = expected_hash(bodies, order) == out["result_sha"]
    return {"topo_violations": violations, "hash_ok": hash_ok, "done": out["done"]}


def run(args):
    t0 = time.perf_counter()
    before = resource.getrusage(resource.RUSAGE_CHILDREN)
    p = subprocess.run([BIN, "run", DATA] + args, capture_output=True, text=True)
    wall = time.perf_counter() - t0
    after = resource.getrusage(resource.RUSAGE_CHILDREN)
    if p.returncode != 0:
        print(p.stdout, p.stderr); sys.exit(1)
    out = json.loads(p.stdout)
    out["_wall_s"] = wall
    out["_cpu_s"] = (after.ru_utime + after.ru_stime) - (before.ru_utime + before.ru_stime)
    out["_child_maxrss_kb"] = after.ru_maxrss
    return out


def median_runs(label, args, bodies, deps, reps=5):
    outs = []
    for _ in range(reps):
        o = run(args)
        o["_verify"] = verify(bodies, deps, o)
        outs.append(o)
    med = statistics.median(o["elapsed_ms"] for o in outs)
    print(f"{label}: median {med:.1f}ms  range {min(o['elapsed_ms'] for o in outs):.1f}-{max(o['elapsed_ms'] for o in outs):.1f}  "
          f"done={outs[0]['done']} viol={outs[0]['_verify']['topo_violations']} hash_ok={outs[0]['_verify']['hash_ok']}")
    return outs, med


def main():
    bodies = gen()
    deps = ground_truth(bodies)
    total_bytes = sum(len(b.encode()) for b in bodies.values())
    print(f"dataset: {len(bodies)} files, {total_bytes} bytes, "
          f"edges={sum(len(d) for d in deps.values())}")

    # Alternating before/after to spread machine noise.
    before_outs, after_outs = [], []
    for _ in range(5):
        o = run(["--mode", "before", "--draw", "on"]); o["_verify"] = verify(bodies, deps, o); before_outs.append(o)
        o = run(["--mode", "after", "--draw", "on"]); o["_verify"] = verify(bodies, deps, o); after_outs.append(o)
    nodraw_outs, nodraw_med = median_runs("after nodraw", ["--mode", "after", "--draw", "off"], bodies, deps, 3)
    warm = run(["--mode", "after", "--draw", "on", "--passes", "2"])
    warm["_verify"] = verify(bodies, deps, warm)
    crash = run(["--mode", "after", "--draw", "on", "--crash", "g00/f0_5.py"])
    crash["_verify"] = verify(bodies, deps, crash)
    cancel = run(["--mode", "after", "--draw", "on", "--cancel-after-ms", "15", "--burn-scale", "30"])

    def med(outs, k): return statistics.median(o[k] for o in outs)
    res = {
        "dataset": {"files": len(bodies), "bytes": total_bytes,
                    "edges": sum(len(d) for d in deps.values())},
        "before": {"median_ms": med(before_outs, "elapsed_ms"),
                   "range_ms": [min(o["elapsed_ms"] for o in before_outs), max(o["elapsed_ms"] for o in before_outs)],
                   "cpu_s": med(before_outs, "_cpu_s"), "rss_kb": med(before_outs, "rss_kb"),
                   "card_bytes": before_outs[0]["card_bytes"], "body_bytes": before_outs[0]["body_bytes"],
                   "done": before_outs[0]["done"], "verify": before_outs[0]["_verify"],
                   "drawing_bytes": before_outs[0]["drawing_bytes"]},
        "after": {"median_ms": med(after_outs, "elapsed_ms"),
                  "range_ms": [min(o["elapsed_ms"] for o in after_outs), max(o["elapsed_ms"] for o in after_outs)],
                  "cpu_s": med(after_outs, "_cpu_s"), "rss_kb": med(after_outs, "rss_kb"),
                  "card_bytes": after_outs[0]["card_bytes"], "body_bytes": after_outs[0]["body_bytes"],
                  "done": after_outs[0]["done"], "verify": after_outs[0]["_verify"],
                  "cache_hits": after_outs[0]["cache_hits"], "cache_misses": after_outs[0]["cache_misses"],
                  "teams_used": after_outs[0]["teams_used"], "max_concurrent": max(o["max_concurrent"] for o in after_outs),
                  "drawing_bytes": after_outs[0]["drawing_bytes"], "drawing_events": after_outs[0]["drawing_events"]},
        "after_nodraw_median_ms": nodraw_med,
        "warm_pass": {"pass1_ms": warm["elapsed_ms"], "pass2_ms": warm["pass2_ms"],
                      "pass2_hits": warm["pass2_hits"], "verify": warm["_verify"]},
        "crash": {"done": crash["done"], "attempts": crash["attempts"], "verify": crash["_verify"]},
        "cancel": {"done": cancel["done"], "aborted": cancel["aborted"], "blocked": cancel["blocked"],
                   "cancel_latency_ms": cancel["cancel_latency_ms"]},
    }
    res["speedup_median"] = res["before"]["median_ms"] / res["after"]["median_ms"]
    json.dump(res, open(os.path.join(HERE, "results.json"), "w"), indent=1)
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
