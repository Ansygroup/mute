#!/usr/bin/env python3
"""Fair local benchmark: Muse-method proxy vs current Mute Rust slice.

One large deterministic task, identical synthetic input, evidence-gated:
rebuild all 2400 surfaces respecting declared dependencies; success only if
an independent verifier recomputes the same artifact hashes and counts.
Alternating order, 7 repetitions each, subprocess wall time + peak RSS.
No LLM is called; token/money cost is therefore unavailable, not estimated.
"""
import hashlib, json, os, re, resource, shutil, statistics, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "input-project")
MUTE_BIN = os.path.expanduser(
    "~/workspace/accel-2026-12-26/08-new-architecture/12-swarm-rebuild/rust/target/release/mute-swarm")
N_FILES, REPS, WORKERS = 2400, 7, 8
BRIEF_BYTES = 217  # exact brief bytes from muse_proxy.BRIEF; counted once for Mute

def generate():
    if os.path.isdir(ROOT):
        shutil.rmtree(ROOT)
    total = 0
    for i in range(N_FILES):
        sub = f"pkg{i % 24:02d}/mod{i % 7}"
        os.makedirs(os.path.join(ROOT, sub), exist_ok=True)
        name = f"{sub}/f{i:04d}.py"
        lines = []
        if i > 0 and i % 5 != 0:
            prev = i - 1
            lines.append(f"# depends: pkg{prev % 24:02d}/mod{prev % 7}/f{prev:04d}.py")
        lines.append(f"# module {i} synthetic")
        for j in range(40 + (i % 23)):
            if j % 11 == 0:
                lines.append("")
            elif j % 7 == 0:
                lines.append(f"# note {i} {j}" + (" TODO" if j % 21 == 0 else ""))
            else:
                lines.append(f"value_{i}_{j} = {i * 1000 + j}  # synthetic payload text")
        body = "\n".join(lines) + "\n"
        total += len(body.encode())
        with open(os.path.join(ROOT, name), "w") as fh:
            fh.write(body)
    return total

def verifier():
    """Independent recomputation: canonical artifact hash, Mute-order hash, counts."""
    surfaces = {}
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames.sort()
        for fn in sorted(filenames):
            path = os.path.join(dirpath, fn)
            rel = os.path.relpath(path, ROOT).replace(os.sep, "/")
            raw = open(path, "rb").read()
            text = raw.decode()
            deps = [ln.strip()[len("# depends:"):].strip()
                    for ln in text.splitlines() if ln.strip().startswith("# depends:")]
            sha12 = hashlib.sha256(raw).hexdigest()[:12]
            out = [f"# rebuilt-from {rel} sha12={sha12}"]
            out += [ln.rstrip() for ln in text.splitlines()]
            out.append(f"# end {rel}")
            surfaces[rel] = {"artifact": "\n".join(out) + "\n", "depends": deps,
                             "lines": len(text.splitlines()),
                             "blank": sum(1 for ln in text.splitlines() if not ln.strip()),
                             "comments": sum(1 for ln in text.splitlines() if ln.strip().startswith("#"))}
    canon = hashlib.sha256()
    for name in sorted(surfaces):
        canon.update(name.encode()); canon.update(surfaces[name]["artifact"].encode())
    # Mute wave order with WORKERS workers: ready sorted, zip with workers.
    done, order = set(), []
    pending = set(surfaces)
    while pending:
        ready = sorted(n for n in pending
                       if all(d in done or d not in surfaces for d in surfaces[n]["depends"]))
        if not ready:
            break
        wave = ready[:WORKERS]
        for n in wave:
            order.append(n); done.add(n); pending.discard(n)
    mute_digest = hashlib.sha256()
    for name in order:
        mute_digest.update(name.encode()); mute_digest.update(surfaces[name]["artifact"].encode())
    topo_ok = all(
        order.index(d) < order.index(n)
        for n in surfaces for d in surfaces[n]["depends"] if d in surfaces)
    return {
        "files": len(surfaces), "canonical_sha256": canon.hexdigest(),
        "mute_order_sha256": mute_digest.hexdigest(), "topo_ok": topo_ok,
        "lines": sum(s["lines"] for s in surfaces.values()),
        "blank": sum(s["blank"] for s in surfaces.values()),
        "comments": sum(s["comments"] for s in surfaces.values()),
    }

def run_timed(cmd):
    before = resource.getrusage(resource.RUSAGE_CHILDREN)
    t0 = time.perf_counter()
    proc = subprocess.run(cmd, capture_output=True, text=True)
    wall = time.perf_counter() - t0
    after = resource.getrusage(resource.RUSAGE_CHILDREN)
    return {
        "wall_s": wall, "exit": proc.returncode,
        "stdout_bytes": len(proc.stdout.encode()),
        "cpu_s_delta": (after.ru_utime - before.ru_utime) + (after.ru_stime - before.ru_stime),
        "child_peak_rss_kb_cumulative_max": after.ru_maxrss,
        "stdout": proc.stdout, "stderr": proc.stderr[-500:],
    }

def main():
    body_bytes = generate()
    truth = verifier()
    runs = {"muse_proxy": [], "mute_rust": []}
    for rep in range(REPS):
        order = ["muse_proxy", "mute_rust"] if rep % 2 == 0 else ["mute_rust", "muse_proxy"]
        for which in order:
            if which == "muse_proxy":
                r = run_timed([sys.executable, os.path.join(HERE, "muse_proxy.py"), ROOT])
                data = json.loads(r.pop("stdout"))
                r["ok"] = (r["exit"] == 0 and data["files_done"] == truth["files"]
                           and data["canonical_sha256"] == truth["canonical_sha256"]
                           and data["lines"] == truth["lines"])
                r["data"] = data
            else:
                r = run_timed([MUTE_BIN, "rebuild", ROOT, str(WORKERS), "nodraw"])
                out = r.pop("stdout")
                m = re.search(r"result_sha256=([0-9a-f]{64})", out)
                indicator_lines = [ln for ln in out.splitlines() if ln.startswith("{")]
                indicator_bytes = sum(len(ln.encode()) + 1 for ln in indicator_lines)
                r["ok"] = (r["exit"] == 0 and m is not None
                           and m.group(1) == truth["mute_order_sha256"]
                           and len(indicator_lines) == truth["files"])
                r["data"] = {"result_sha256": m.group(1) if m else None,
                             "indicator_bytes": indicator_bytes,
                             "surfaces": len(indicator_lines), "workers": WORKERS,
                             "orchestration_payload_bytes": BRIEF_BYTES + indicator_bytes}
            runs[which].append(r)
    summary = {}
    for which, rs in runs.items():
        walls = sorted(r["wall_s"] for r in rs)
        summary[which] = {
            "reps": len(rs), "all_ok": all(r["ok"] for r in rs),
            "wall_s_median": statistics.median(walls),
            "wall_s_min": walls[0], "wall_s_max": walls[-1],
            "wall_s_all": walls,
            "cpu_s_median": statistics.median([r["cpu_s_delta"] for r in rs]),
            "stdout_bytes": rs[0]["stdout_bytes"],
            "data": rs[0]["data"],
        }
    result = {
        "task": f"rebuild {N_FILES} synthetic surfaces respecting declared deps, evidence hash",
        "input_body_bytes": body_bytes, "truth": truth, "summary": summary,
        "mute_binary_bytes": os.path.getsize(MUTE_BIN),
        "muse_proxy_script_bytes": os.path.getsize(os.path.join(HERE, "muse_proxy.py")),
        "cost_tokens_money": "unavailable: no LLM/API called in either path; not estimated",
        "note": "Muse path is a deterministic orchestration proxy, not the Muse product; "
                "Mute path is the current Rust slice, not a complete product. "
                "Task is deterministic rebuild, which structurally favors a kernel.",
    }
    with open(os.path.join(HERE, "results.json"), "w") as fh:
        json.dump(result, fh, indent=2, ensure_ascii=False)
    print(json.dumps(result, indent=2, ensure_ascii=False))

if __name__ == "__main__":
    main()
