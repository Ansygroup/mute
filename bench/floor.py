#!/usr/bin/env python3
"""The floor tier: the benchmark that decides.

Ahmed's rule is that the system has to be legendary on the weakest hardware,
not the strongest. A 16 GB runner saying a model is fine is exactly the number
that misleads, so this script re-runs the same three requests under a 4 GB
memory cap and two threads, and turns the result into one verdict per model:

    runs | runs but too slow | does not fit

The verdict is about behaviour, not weights. At the floor the system has to
hear (transcribe), see (OCR), think and answer (chat) and speak (TTS). A tier
that can see but not answer is a fail, not a partial pass.

The cap mechanism is labelled in the output, because the three options are not
equivalent: a real cgroup limits resident memory, an RLIMIT_AS limits address
space (torch reserves far more than it touches), and no cap at all means the
verdict is about this machine rather than about the floor.

Usage:
    python3 bench/floor.py --out floor-results.json
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from hwprofile import hardware_profile  # noqa: E402

SPEECH_TEXT = "إزاي الحال يا ميوت، تمام؟"
CAP_GB = 4

# What "too slow" means, in one place. These are product thresholds, not
# measurements: speech slower than real time is unusable in a conversation,
# an OCR pass over one screen beyond three seconds is not "instant", and a
# first token beyond three seconds is not an answer.
MAX_RTF = 1.0
MAX_OCR_S = 3.0
MAX_CHAT_FIRST_TOKEN_S = 3.0
# above this share of the cap the model is one allocation away from the killer
FIT_HEADROOM = 0.85


def cap_command(cap_gb):
    """Return (argv_prefix, mechanism_name) or (None, reason)."""
    if shutil.which("systemd-run"):
        try:
            probe = subprocess.run(
                ["systemd-run", "--scope", "--quiet", "-p",
                 "MemoryMax=%dG" % cap_gb, "/bin/true"],
                capture_output=True, timeout=15)
        except (subprocess.TimeoutExpired, OSError):
            probe = None
        if probe is not None and probe.returncode == 0:
            return (["systemd-run", "--scope", "--quiet", "-p",
                     "MemoryMax=%dG" % cap_gb], "cgroup (systemd-run MemoryMax)")
    if os.path.exists("/sys/fs/cgroup/cgroup.controllers"):
        return (None, "no cgroup access; runner would not allow systemd-run")
    return (None, "no cgroup access")


def post(port, path, body, timeout=900):
    req = urllib.request.Request(
        "http://127.0.0.1:%d%s" % (port, path),
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"})
    t0 = time.time()
    r = urllib.request.urlopen(req, timeout=timeout)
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
    return {"total": round(time.time() - t0, 3),
            "ttfa": round(first or 0, 3), "bytes": n, "body": payload}


def rss_mb(pid):
    try:
        with open("/proc/%d/status" % pid) as f:
            for line in f:
                if line.startswith("VmHWM:"):
                    return round(int(line.split()[1]) / 1024, 1)
    except OSError:
        pass
    return 0.0


def verdict(rss, cap_gb, killed, slow):
    if killed:
        return "does not fit"
    if rss and rss > cap_gb * 1024 * FIT_HEADROOM:
        return "does not fit"
    if slow:
        return "runs but too slow"
    return "runs"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8820)
    ap.add_argument("--threads", type=int, default=2)
    ap.add_argument("--cap-gb", type=int, default=CAP_GB)
    ap.add_argument("--image", default=os.path.join(HERE, "assets", "sample-ar.png"))
    ap.add_argument("--out", default="floor-results.json")
    a = ap.parse_args()

    prof = hardware_profile()
    print("## hardware profile (the chameleon's input)")
    print("```json")
    print(json.dumps(prof, indent=1))
    print("```")

    floor = prof["floor_definition"]["laptop"]
    below = (prof["mem_total_gb"] or 0) < floor["mem_gb"] or \
            (prof["cores"] or 0) < floor["cores"]
    if below:
        print("::warning::this machine (%.1f GB, %s cores) is BELOW the floor "
              "(%.1f GB, %s cores). A pass here is a pass at the floor; a fail "
              "here does not prove failure at the floor."
              % (prof["mem_total_gb"] or 0, prof["cores"], floor["mem_gb"],
                 floor["cores"]))

    prefix, mechanism = cap_command(a.cap_gb)
    print("\nmemory cap: %s" % mechanism)
    if prefix is None:
        print("::warning::running UNCAPPED - the verdict is about this machine, "
              "not about the %d GB floor" % a.cap_gb)

    env = dict(os.environ)
    env["MUTE_TORCH_THREADS"] = str(a.threads)
    log = open("/tmp/floor-server.log", "w")
    cmd = (prefix or []) + [sys.executable, os.path.join(HERE, "server.py"),
                            "--port", str(a.port)]
    srv = subprocess.Popen(cmd, env=env, stdout=log, stderr=log)

    def ready():
        for _ in range(240):
            try:
                h = json.loads(urllib.request.urlopen(
                    "http://127.0.0.1:%d/health" % a.port, timeout=1).read())
                if h.get("filler_ready"):
                    return True
            except Exception:
                pass
            if srv.poll() is not None:
                return False
            time.sleep(0.5)
        return False

    results = {"profile": prof, "cap": {"gb": a.cap_gb, "mechanism": mechanism},
               "threads": a.threads, "below_floor_machine": below, "models": {},
               "behaviour": {}}
    try:
        if not ready():
            print("::error::the server did not come up under the %d GB cap - "
                  "that is a 'does not fit' for every model it serves" % a.cap_gb)
            results["models"]["waraqa-v1-int8"] = {"verdict": "does not fit"}
            results["models"]["nabra-82m-ar"] = {"verdict": "does not fit"}
        else:
            post(a.port, "/v1/audio/speech", {"input": SPEECH_TEXT, "format": "pcm"})
            sp = post(a.port, "/v1/audio/speech", {"input": SPEECH_TEXT, "format": "pcm"})
            audio_s = sp["bytes"] / 2 / 24000
            rtf = round(sp["total"] / audio_s, 2) if audio_s else None
            speech_rss = rss_mb(srv.pid)
            ocr = post(a.port, "/v1/ocr", {"image_path": a.image})
            ocr_rss = rss_mb(srv.pid)
            chat = post(a.port, "/v1/chat/completions",
                        {"model": "m", "messages": [{"role": "user",
                                                     "content": "مرحبا"}]})
            body = chat["body"].decode("utf-8", "replace")

            results["models"]["nabra-82m-ar"] = {
                "peak_rss_mb": speech_rss,
                "seconds": sp["total"], "audio_seconds": round(audio_s, 2),
                "real_time_factor": rtf,
                "verdict": verdict(speech_rss, a.cap_gb, False,
                                   bool(rtf and rtf > MAX_RTF)),
            }
            results["models"]["waraqa-v1-int8"] = {
                "peak_rss_mb": ocr_rss, "seconds": ocr["total"],
                "verdict": verdict(ocr_rss, a.cap_gb, False,
                                   ocr["total"] > MAX_OCR_S),
            }
            results["behaviour"] = {
                "see": "pass" if results["models"]["waraqa-v1-int8"]["verdict"] == "runs" else "fail",
                "speak": "pass" if results["models"]["nabra-82m-ar"]["verdict"] == "runs" else "fail",
                "think_answer": ("fail (no writer model on this machine; the "
                                 "chat endpoint is a placeholder)"
                                 if "placeholder" in body else
                                 "pass" if chat["ttfa"] <= MAX_CHAT_FIRST_TOKEN_S
                                 else "fail (too slow)"),
                "hear": "fail (no ASR model on this machine)",
            }
    finally:
        srv.terminate()
        try:
            srv.wait(timeout=20)
        except subprocess.TimeoutExpired:
            srv.kill()
        log.close()

    b = results["behaviour"]
    results["floor_verdict"] = (
        "pass" if all(str(v).startswith("pass") for v in b.values()) else "fail")

    print("\n## floor verdict")
    print("| model | peak RSS MB | seconds | verdict |")
    print("| --- | ---: | ---: | --- |")
    for name, r in results["models"].items():
        print("| %s | %s | %s | **%s** |"
              % (name, r.get("peak_rss_mb", "-"), r.get("seconds", "-"),
                 r["verdict"]))
    print("\n## floor behaviour (hear, see, think, answer, speak)")
    print("| capability | result |")
    print("| --- | --- |")
    for k in ("hear", "see", "think_answer", "speak"):
        print("| %s | %s |" % (k, b.get(k, "not measured")))
    print("\n**floor verdict: %s**" % results["floor_verdict"])

    with open(a.out, "w") as f:
        json.dump(results, f, ensure_ascii=False, indent=1)
    print("\nwrote %s" % a.out)
    return 0 if results["floor_verdict"] == "pass" else 1


if __name__ == "__main__":
    sys.exit(main())
