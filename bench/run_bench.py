#!/usr/bin/env python3
"""Benchmark the mute-local server: the same short speech request at several
thread counts, plus the chat and OCR requests, on whatever machine this runs.

This exists because our own box has 1 vCPU, so a 4-thread measurement is
impossible there. It measures the real HTTP endpoints rather than calling the
model directly, so the number includes the server the phone would talk to.

Usage:
    python3 bench/run_bench.py --threads 1,4 --out bench-results.json

Outputs a markdown table on stdout (the workflow appends it to the job
summary) and a JSON file with the raw samples.
"""
import argparse
import json
import os
import platform
import shutil
import statistics
import subprocess  # nosec B404 - it starts the benchmark server with this interpreter, nothing else
import sys
import tempfile
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.join(HERE, "server.py")

SPEECH_TEXT = "إزاي الحال يا ميوت، تمام؟"
REPS = 3


def machine_facts():
    """Same definition the server serves at /v1/profile - imported, not copied."""
    sys.path.insert(0, HERE)
    try:
        from hwprofile import hardware_profile
        return hardware_profile()
    except Exception:
        pass
    return _machine_facts_fallback()


def _machine_facts_fallback():
    mem_kb = 0
    with open("/proc/meminfo") as f:
        for line in f:
            if line.startswith("MemTotal:"):
                mem_kb = int(line.split()[1])
                break
    cpu = ""
    try:
        with open("/proc/cpuinfo") as f:
            for line in f:
                if line.startswith("model name"):
                    cpu = line.split(":", 1)[1].strip()
                    break
    except OSError:
        pass
    return {
        "nproc": os.cpu_count(),
        "mem_total_gb": round(mem_kb / 1024 / 1024, 2),
        "cpu": cpu,
        "platform": platform.platform(),
        "python": platform.python_version(),
    }


def sha256(path, limit=None):
    import hashlib
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(1 << 20)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def model_shas(paths):
    out = {}
    for p in paths:
        if p and os.path.isfile(p):
            out[os.path.basename(p)] = {
                "path": p,
                "bytes": os.path.getsize(p),
                "sha256": sha256(p),
            }
    return out


def post(port, path, body, timeout=600):
    req = urllib.request.Request(
        "http://127.0.0.1:%d%s" % (port, path),
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    t0 = time.time()
    r = urllib.request.urlopen(req, timeout=timeout)  # nosec B310 - the URL is built from a constant in this file, never from a response or an argument
    first = None
    n = 0
    payload = b""
    while True:
        b = r.read(8192)
        if not b:
            break
        if first is None:
            first = time.time() - t0
        n += len(b)
        if n <= (1 << 20):
            payload += b
    return {"total": time.time() - t0, "ttfa": first or time.time() - t0,
            "bytes": n, "body": payload}


def ocr_body(path, latin_pass=True):
    """The OCR endpoint takes the image bytes; there is no path parameter."""
    import base64
    blob = base64.b64encode(open(path, "rb").read()).decode("ascii")
    return {"image_base64": blob, "latin_pass": latin_pass}


def ocr_post(port, path, latin_pass=True):
    return post(port, "/v1/ocr", ocr_body(path, latin_pass))


def proc_cpu(pid):
    with open("/proc/%d/stat" % pid) as f:
        parts = f.read().split()
    return int(parts[13]) + int(parts[14])


def proc_threads(pid):
    try:
        with open("/proc/%d/status" % pid) as f:
            for line in f:
                if line.startswith("Threads:"):
                    return int(line.split()[1])
    except OSError:
        pass
    return None


def proc_rss_kb(pid):
    try:
        with open("/proc/%d/status" % pid) as f:
            for line in f:
                if line.startswith("VmHWM:"):
                    return int(line.split()[1])
    except OSError:
        pass
    return 0


def start_server(port, threads, env_extra):
    env = dict(os.environ)
    env.update(env_extra)
    if threads is not None:
        env["MUTE_TORCH_THREADS"] = str(threads)
    log = open(os.path.join(tempfile.gettempdir(), "bench-server-%s.log" % (threads or "default")), "w")
    p = subprocess.Popen([sys.executable, SERVER, "--port", str(port)],  # nosec B603 - fixed argv: this interpreter and a path in this repo
                         env=env, stdout=log, stderr=log)
    for _ in range(240):
        try:
            h = json.loads(urllib.request.urlopen(  # nosec B310 - loopback health check on the port this script just started
                "http://127.0.0.1:%d/health" % port, timeout=1).read())
            if h.get("filler_ready"):
                return p, log
        except Exception:  # nosec B110 - the health endpoint refuses connections until the server is up; that is the wait
            pass
        if p.poll() is not None:
            raise RuntimeError("server exited during startup; see the log")
        time.sleep(0.5)
    raise RuntimeError("server did not become ready")


def measure(port, pid, path, body, hz):
    c0 = proc_cpu(pid)
    t0 = time.time()
    r = post(port, path, body)
    wall = time.time() - t0
    c1 = proc_cpu(pid)
    cpu = (c1 - c0) / hz
    r.update({
        "cpu_seconds": round(cpu, 3),
        "cpu_pct_of_one_core": round(100 * cpu / wall, 1) if wall else None,
        "threads": proc_threads(pid),
        "peak_rss_mb": round(proc_rss_kb(pid) / 1024, 1),
    })
    return r


def run_one(port, threads, image, out):
    p, log = start_server(port, threads, {})
    hz = os.sysconf("SC_CLK_TCK")
    try:
        # warm up so the first-inference cost does not land in the sample
        post(port, "/v1/audio/speech", {"input": SPEECH_TEXT, "format": "pcm"})
        speech = [measure(port, p.pid, "/v1/audio/speech",
                          {"input": SPEECH_TEXT, "format": "pcm"}, hz)
                  for _ in range(REPS)]
        chat = measure(port, p.pid, "/v1/chat/completions",
                       {"model": "m",
                        "messages": [{"role": "user", "content": "مرحبا"}]}, hz)
        ocr = measure(port, p.pid, "/v1/ocr", ocr_body(image), hz)
        wall = [s["total"] for s in speech]
        out["threads_%s" % threads] = {
            "speech_reps": [round(w, 3) for w in wall],
            "speech_median_s": round(statistics.median(wall), 3),
            "speech_ttfa_median_s": round(statistics.median(
                [s["ttfa"] for s in speech]), 3),
            "speech_cpu_pct": speech[-1]["cpu_pct_of_one_core"],
            "speech_peak_rss_mb": max(s["peak_rss_mb"] for s in speech),
            "process_threads_during_speech": speech[-1]["threads"],
            "chat_total_s": round(chat["total"], 4),
            "chat_cpu_pct": chat["cpu_pct_of_one_core"],
            "ocr_total_s": round(ocr["total"], 3),
            "ocr_cpu_pct": ocr["cpu_pct_of_one_core"],
            "ocr_peak_rss_mb": ocr["peak_rss_mb"],
            "ocr_text_head": ocr["body"].decode("utf-8", "replace")[:200],
        }
    finally:
        p.terminate()
        try:
            p.wait(timeout=20)
        except subprocess.TimeoutExpired:
            p.kill()
        log.close()
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--threads", default="1,4")
    ap.add_argument("--out", default="bench-results.json")
    ap.add_argument("--image", default=os.path.join(HERE, "assets", "sample-ar.png"))
    ap.add_argument("--port", type=int, default=8810)
    ap.add_argument("--min-cores", type=int, default=4)
    ap.add_argument("--min-ram-gb", type=float, default=8.0)
    a = ap.parse_args()

    facts = machine_facts()
    print("## hardware profile (the chameleon's input)")
    print("```json")
    print(json.dumps(facts, indent=1, ensure_ascii=False))
    print("```")

    cores = facts.get("cores") or facts.get("nproc")
    mem_gb = facts.get("mem_total_gb") or 0
    ok = True
    if cores < a.min_cores:
        print("::error::this runner has %d cores, the benchmark claims at least "
              "%d. A thread-count comparison is meaningless below that."
              % (cores, a.min_cores))
        ok = False
    if mem_gb < a.min_ram_gb:
        print("::error::this runner has %.1f GB RAM, the benchmark claims at "
              "least %.1f GB." % (mem_gb, a.min_ram_gb))
        ok = False
    if not ok:
        return 2

    models = model_shas([
        os.path.join(HERE, "models", "kokoro_arabic.pth"),
        os.path.join(HERE, "models", "af_msa.pt"),
        os.path.join(HERE, "cache", "waraqa", "v1-int8", "v1-int8.onnx"),
        os.path.join(HERE, "cache", "waraqa", "v1-int8", "lines.onnx"),
    ])
    print("## models")
    print("| file | bytes | sha256 |")
    print("| --- | ---: | --- |")
    for name, m in models.items():
        print("| %s | %d | `%s` |" % (name, m["bytes"], m["sha256"][:32]))
    if not models:
        print("::error::no model files found next to bench/server.py")
        return 2

    results = {"machine": facts, "models": models, "runs": {}}
    port = a.port
    for t in a.threads.split(","):
        t = t.strip()
        if not t:
            continue
        threads = None if t == "default" else int(t)
        results["runs"] = run_one(port, threads, a.image, results["runs"])
        port += 1

    print("## results")
    print("| threads | speech median s | speech ttfa s | CPU% of one core | "
          "peak RSS MB | process threads | chat s | OCR s |")
    print("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |")
    for key, r in results["runs"].items():
        print("| %s | %.3f | %.3f | %s | %.0f | %s | %.4f | %.3f |"
              % (key.replace("threads_", ""), r["speech_median_s"],
                 r["speech_ttfa_median_s"], r["speech_cpu_pct"],
                 r["speech_peak_rss_mb"], r["process_threads_during_speech"],
                 r["chat_total_s"], r["ocr_total_s"]))

    with open(a.out, "w") as f:
        json.dump(results, f, ensure_ascii=False, indent=1)
    print("\nwrote %s" % a.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
