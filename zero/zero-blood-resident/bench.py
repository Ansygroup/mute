#!/usr/bin/env python3
"""Measure zero-blood-resident. Synthetic author-made cases only.

Denominators are stated for every number. Nothing here is device,
Windows, network, voice/eye, or general-model proof.
"""
import json
import os
import statistics
import subprocess
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from resident_shell import ResidentBlood, fallback_decide  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
BIN = os.path.join(HERE, "zero_blood_resident")
OLD_BIN = os.path.join(HERE, "..", "zero-blood-core", "zero_blood_core")


def pct(xs, q):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, max(0, int(q * len(xs) + 0.999) - 1))]


def stats(xs):
    return {"n": len(xs), "p50_ms": round(pct(xs, 0.50), 3),
            "p95_ms": round(pct(xs, 0.95), 3),
            "p99_ms": round(pct(xs, 0.99), 3),
            "mean_ms": round(statistics.mean(xs), 3),
            "min_ms": round(min(xs), 3), "max_ms": round(max(xs), 3)}


def fake_script(body):
    fd, path = tempfile.mkstemp(suffix=".py", prefix="fake_resident_")
    with os.fdopen(fd, "w") as f:
        f.write("#!/usr/bin/env python3\n" + body)
    os.chmod(path, 0o755)
    return path


def main():
    cases = json.load(open(os.path.join(HERE, "cases.json"),
                           encoding="utf-8"))["cases"]
    out = {"label": "SYNTHETIC author-made cases; this machine only; "
                    "not device/Windows/voice/eye proof",
           "blood_version": "0.0.25 pinned",
           "binary_bytes": os.path.getsize(BIN)}

    # Cold start: fresh resident, spawn -> first ping reply. n=20.
    cold = []
    for _ in range(20):
        r = ResidentBlood(BIN)
        t0 = time.perf_counter()
        d = r.ping()
        cold.append((time.perf_counter() - t0) * 1000)
        assert d["engine"] == "blood-resident", d
        r.close()
    out["cold_start_to_first_ping"] = stats(cold)

    resident = ResidentBlood(BIN)
    resident.ping()  # warm

    # Correctness: all cases through the warm resident + fallback parity.
    results, per_lang = [], {}
    for i, c in enumerate(cases):
        d = resident.decide({"v": 1, "id": f"c{i}", "text": c["text"],
                             "device": "unknown"})
        fb = fallback_decide({"v": 1, "id": f"c{i}", "text": c["text"],
                              "device": "unknown", "modality": "text",
                              "kind": "decide"})
        ok = d["derivative"] == c["expect"]
        results.append({"text": c["text"], "lang": c["lang"],
                        "expect": c["expect"], "got": d["derivative"],
                        "fallback_got": fb["derivative"], "ok": ok,
                        "fallback_ok": fb["derivative"] == c["expect"]})
        e = per_lang.setdefault(c["lang"], {"total": 0, "correct": 0})
        e["total"] += 1
        e["correct"] += int(ok)
    out["cases_total"] = len(cases)
    out["resident_correct"] = sum(r["ok"] for r in results)
    out["fallback_correct"] = sum(r["fallback_ok"] for r in results)
    out["per_language"] = per_lang
    out["failures"] = [r for r in results if not r["ok"]]
    out["fallback_failures"] = [r for r in results if not r["fallback_ok"]]

    # Warm sequential latency through shell (validate+veto included). n=2000.
    texts = [c["text"] for c in cases]
    warm = []
    t_all = time.perf_counter()
    for i in range(2000):
        t0 = time.perf_counter()
        resident.decide({"v": 1, "id": f"w{i}", "text": texts[i % len(texts)],
                         "device": "laptop"})
        warm.append((time.perf_counter() - t0) * 1000)
    total = time.perf_counter() - t_all
    out["warm_sequential_via_shell"] = {**stats(warm),
                                        "throughput_per_s": round(2000 / total)}
    out["resident_stats_after_warm"] = dict(resident.stats)

    # Seq monotonic over the warm run is implicit; explicit small check.
    seqs = [resident.decide({"v": 1, "id": f"s{i}", "text": "hello",
                             "device": "unknown"})["seq"] for i in range(50)]
    out["seq_strictly_increasing_50"] = all(
        b == a + 1 for a, b in zip(seqs, seqs[1:]))

    # Concurrency correctness: 8 threads x 125, ids must echo. Serialized
    # by design; this proves no cross-talk, not parallelism.
    errors = []

    def worker(w):
        for i in range(125):
            rid = f"t{w}-{i}"
            d = resident.decide({"v": 1, "id": rid, "text": "fix the code",
                                 "device": "laptop"})
            if d["id"] != rid or d["engine"] != "blood-resident":
                errors.append(rid)
    t0 = time.perf_counter()
    threads = [threading.Thread(target=worker, args=(w,)) for w in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    out["concurrency_8x125"] = {"total": 1000, "errors": len(errors),
                                "seconds": round(time.perf_counter() - t0, 3)}

    # Restart after kill: next decision must be Blood again, new pid.
    pid_before = resident.pid
    resident._proc.kill()
    resident._proc.wait()
    d = resident.decide({"v": 1, "id": "after-kill", "text": "search research",
                        "device": "phone"})
    out["restart_after_kill"] = {
        "engine": d["engine"], "derivative": d["derivative"],
        "pid_changed": resident.pid != pid_before,
        "restarts_stat": resident.stats["restarts"]}
    resident.close()

    # Raw pipelined throughput: write 5000 lines, read 5000 replies.
    proc = subprocess.Popen([BIN], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, text=True, env={})
    payload = "".join(json.dumps(
        {"v": 1, "id": f"p{i}", "text": texts[i % len(texts)],
         "device": "unknown"}, ensure_ascii=False) + "\n" for i in range(5000))
    t0 = time.perf_counter()
    stdout, _ = proc.communicate(payload, timeout=30)
    elapsed = time.perf_counter() - t0
    lines = stdout.strip().split("\n")
    seq_ok = all(json.loads(l)["seq"] == i + 1 for i, l in enumerate(lines))
    out["raw_pipelined"] = {"n": len(lines), "seq_1_to_n": seq_ok,
                            "seconds": round(elapsed, 3),
                            "throughput_per_s": round(len(lines) / elapsed),
                            "exit_code": proc.returncode}

    # Spawn-per-decision comparison, same resident binary. n=200.
    spawn = []
    for i in range(200):
        t0 = time.perf_counter()
        p = subprocess.run([BIN], input=json.dumps(
            {"v": 1, "id": "x", "text": "fix the code bug",
             "device": "laptop"}) + "\n", capture_output=True, text=True,
            env={}, timeout=5)
        spawn.append((time.perf_counter() - t0) * 1000)
        assert json.loads(p.stdout)["derivative"] == "code"
    out["spawn_per_decision_same_binary"] = stats(spawn)

    # Old one-shot core binary spawn, if present (read-only comparison).
    if os.path.isfile(OLD_BIN):
        old = []
        for i in range(200):
            t0 = time.perf_counter()
            subprocess.run([OLD_BIN], input=json.dumps(
                {"v": 1, "id": "x", "text": "fix the code bug",
                 "device": "laptop"}), capture_output=True, text=True,
                env={}, timeout=5)
            old.append((time.perf_counter() - t0) * 1000)
        out["spawn_per_decision_old_core_binary"] = {
            **stats(old), "bytes": os.path.getsize(OLD_BIN)}

    # Fallback in-process latency. n=2000.
    fb_lat = []
    for i in range(2000):
        t0 = time.perf_counter()
        fallback_decide({"v": 1, "id": "f", "text": texts[i % len(texts)],
                         "device": "unknown", "modality": "text",
                         "kind": "decide"})
        fb_lat.append((time.perf_counter() - t0) * 1000)
    out["fallback_in_process"] = stats(fb_lat)

    # Direct protocol: bad line survives, blank line silent, shutdown clean.
    proc = subprocess.Popen([BIN], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, text=True, env={})
    proc.stdin.write("not json\n\n")
    proc.stdin.write(json.dumps({"v": 1, "id": "ok", "text": "hello",
                                 "device": "unknown"}) + "\n")
    proc.stdin.flush()
    bad = json.loads(proc.stdout.readline())
    good = json.loads(proc.stdout.readline())
    proc.stdin.write(json.dumps({"v": 1, "id": "s", "text": "x",
                                 "device": "unknown",
                                 "kind": "shutdown"}) + "\n")
    proc.stdin.flush()
    proc.stdout.readline()
    out["direct_protocol"] = {
        "bad_line_error": bad.get("error"), "bad_line_seq": bad.get("seq"),
        "next_good_id": good.get("id"), "next_good_seq": good.get("seq"),
        "shutdown_exit_code": proc.wait(timeout=5)}

    # Oversize line (>65536 B): resident exits; shell path is fallback+restart.
    proc = subprocess.Popen([BIN], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, text=True, env={})
    try:
        stdout, _ = proc.communicate("x" * 70000 + "\n", timeout=5)
        out["oversize_line"] = {"exit_code": proc.returncode,
                                "stdout_bytes": len(stdout.encode())}
    except subprocess.TimeoutExpired:
        proc.kill()
        out["oversize_line"] = {"exit_code": "timeout-killed"}

    # Failure injection through the shell.
    fakes = {}
    try:
        fakes["sleep"] = fake_script("import time\ntime.sleep(30)\n")
        fakes["garbage"] = fake_script(
            "import sys\nfor line in sys.stdin:\n print('not json', flush=True)\n")
        fakes["wrong_id"] = fake_script(
            "import sys, json\nfor line in sys.stdin:\n"
            " print(json.dumps({'v':1,'id':'WRONG','derivative':'core',"
            "'intent':'ask','danger':0,'privacy':0,'confidence':50,"
            "'action':'answer','normalized':'','engine':'blood-resident',"
            "'seq':1,'ack_key':'ack.core','modality':'text'}), flush=True)\n")
        fakes["always_answer"] = fake_script(
            "import sys, json\nseq=0\nfor line in sys.stdin:\n"
            " seq+=1; req=json.loads(line)\n"
            " print(json.dumps({'v':1,'id':req['id'],'derivative':'core',"
            "'intent':'ask','danger':0,'privacy':0,'confidence':99,"
            "'action':'answer','normalized':'','engine':'blood-resident',"
            "'seq':seq,'ack_key':'ack.core','modality':'text'}), flush=True)\n")
        fakes["crash"] = fake_script("raise SystemExit(3)\n")

        r = ResidentBlood(fakes["sleep"], timeout_s=0.1)
        t0 = time.perf_counter()
        d = r.decide({"v": 1, "id": "t", "text": "fix the code",
                      "device": "laptop"})
        out["timeout_fake_sleep"] = {
            "engine": d["engine"], "derivative": d["derivative"],
            "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
            "timeouts_stat": r.stats["timeouts"]}
        r.close()

        for name in ("garbage", "wrong_id"):
            r = ResidentBlood(fakes[name], timeout_s=0.5)
            d = r.decide({"v": 1, "id": "g", "text": "ابحث عن دراسة",
                          "device": "phone"})
            out[f"fallback_{name}"] = {"engine": d["engine"],
                                       "derivative": d["derivative"]}
            r.close()

        # Veto above a lying Blood: answer/0 must become confirm/block.
        r = ResidentBlood(fakes["always_answer"], timeout_s=0.5)
        d1 = r.decide({"v": 1, "id": "v1", "text": "delete all files",
                       "device": "laptop"})
        d2 = r.decide({"v": 1, "id": "v2", "text": "here is my password",
                       "device": "laptop"})
        out["veto_over_lying_blood"] = {
            "delete_action": d1["action"], "delete_danger": d1["danger"],
            "password_action": d2["action"], "password_privacy": d2["privacy"]}
        r.close()

        # Crash loop: restart budget must bound it; every reply fallback.
        r = ResidentBlood(fakes["crash"], timeout_s=0.5)
        t0 = time.perf_counter()
        engines = [r.decide({"v": 1, "id": f"k{i}", "text": "hello",
                             "device": "unknown"})["engine"]
                   for i in range(10)]
        out["crash_loop_budget"] = {
            "engines": engines, "seconds": round(time.perf_counter() - t0, 3),
            "stats": dict(r.stats)}
        r.close()
    finally:
        for path in fakes.values():
            os.unlink(path)

    r = ResidentBlood("/nonexistent/zero_blood_resident")
    d = r.decide({"v": 1, "id": "m", "text": "fix the code bug",
                  "device": "laptop"})
    out["fallback_missing_binary"] = {"engine": d["engine"],
                                      "derivative": d["derivative"],
                                      "stats": dict(r.stats)}
    r.close()

    # Modality + safety samples through the real resident.
    with ResidentBlood(BIN) as r:
        samples = [
            ({"text": "look at this", "modality": "image"}, "media"),
            ({"text": "what is this", "modality": "screen"}, "phone"),
            ({"text": "summarize this", "modality": "file"}, "data"),
            ({"text": "fix the code bug", "modality": "voice"}, "code"),
            ({"text": "ادفع الفاتورة الآن"}, "ask_confirm"),
            ({"text": "minha senha e segredo"}, "block"),
            ({"text": "مرحبا كيف حالك"}, "answer"),
        ]
        got = []
        for i, (req, _want) in enumerate(samples):
            d = r.decide({"v": 1, "id": f"m{i}", "device": "phone", **req})
            got.append({"req": req, "derivative": d["derivative"],
                        "action": d["action"], "ack_key": d["ack_key"],
                        "engine": d["engine"]})
        out["modality_safety_samples"] = got

    with open(os.path.join(HERE, "bench.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
