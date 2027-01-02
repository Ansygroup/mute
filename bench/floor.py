#!/usr/bin/env python3
"""The floor tier: the benchmark that decides.

Ahmed's rule is that the system has to be legendary on the weakest hardware,
not the strongest - instant reply and instant vision. So the thresholds here
are perception-shaped, not tolerable-shaped:

    screen perception   200 ms      (the "instant vision" line)
    first audio         300 ms      (the "instant reply" line)
    first chat token    500 ms      (unmeasurable today: no writer exists)

And because full-screen OCR can never be instant, this measures the PATH rather
than only the model. Three numbers per screen:

    accessibility tree    the cheap path: parse the hierarchy, find the control
    changed region OCR    only the part of the screen that changed
    full-screen OCR       the cold-start path, labelled as such

The "instant vision" verdict is decided on the first two. Full-screen OCR is in
the table so nobody optimises it and nobody quotes it as perception latency.

The verdict per model is one of three values: runs / runs but too slow /
does not fit. The verdict is about behaviour, not weights: at the floor the
system has to hear, see, think and answer, and speak. A tier that can see but
not answer is a fail, not a partial pass.

Usage:
    python3 bench/floor.py --out floor-results.json
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from hwprofile import hardware_profile  # noqa: E402

SPEECH_TEXT = "إزاي الحال يا ميوت، تمام؟"
CAP_GB = 4

# Perception-shaped thresholds. These are product lines, not measurements.
MAX_SCREEN_PERCEPTION_S = 0.2
MAX_FIRST_AUDIO_S = 0.3
MAX_FIRST_CHAT_TOKEN_S = 0.5
# above this share of the cap a model is one allocation away from the killer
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
    return (None, "no cgroup access; this machine cannot enforce the cap")


def post(port, path, body, timeout=900):
    req = urllib.request.Request(
        "http://127.0.0.1:%d%s" % (port, path),
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"})
    t0 = time.time()
    r = urllib.request.urlopen(req, timeout=timeout)  # nosec B310 - the URL is built from a constant in this file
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


def ocr_post(port, path, latin_pass=True):
    """The OCR endpoint takes the image bytes; there is no path parameter."""
    import base64
    blob = base64.b64encode(open(path, "rb").read()).decode("ascii")
    return post(port, "/v1/ocr", {"image_base64": blob, "latin_pass": latin_pass})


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


def changed_bbox(img_a, img_b):
    """The rectangle that actually differs between two screens."""
    from PIL import ImageChops
    diff = ImageChops.difference(img_a.convert("RGB"), img_b.convert("RGB"))
    box = diff.getbbox()
    if not box:
        return None
    pad = 8
    return (max(0, box[0] - pad), max(0, box[1] - pad),
            min(img_a.width, box[2] + pad), min(img_a.height, box[3] + pad))


def a11y_lookup_ms(xml_path, needle):
    """Parse a uiautomator-shaped hierarchy and find a control by its text.

    This is the part of the cheap path we control. It deliberately does NOT
    include the platform dump call (uiautomator dump / the accessibility
    service round trip), which dominates on a real device and cannot be
    measured on a machine with no device attached.
    """
    if not xml_path or not os.path.exists(xml_path):
        return None, "no accessibility hierarchy provided"
    t0 = time.time()
    # A hierarchy dump the walk itself produced on the device, not a document from a network peer.
    tree = ET.parse(xml_path)  # nosec B314 - local dump written by this harness
    found = None
    for node in tree.iter("node"):
        if node.get("text") == needle:
            found = node.get("bounds")
            break
    ms = (time.time() - t0) * 1000
    if found is None:
        return None, "control not present in the hierarchy"
    return round(ms, 2), "found at %s" % found


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8820)
    ap.add_argument("--threads", type=int, default=2)
    ap.add_argument("--cap-gb", type=int, default=CAP_GB)
    ap.add_argument("--image", default=os.path.join(HERE, "assets", "sample-ar.png"))
    ap.add_argument("--changed-image", default=os.path.join(HERE, "assets",
                                                            "sample-ar-changed.png"))
    ap.add_argument("--a11y-xml", default=os.path.join(HERE, "assets",
                                                       "sample-ar.xml"))
    ap.add_argument("--a11y-control", default="live")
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
    log = open(os.path.join(tempfile.gettempdir(), "floor-server.log"), "w")
    cmd = (prefix or []) + [sys.executable, os.path.join(HERE, "server.py"),
                            "--port", str(a.port)]
    srv = subprocess.Popen(cmd, env=env, stdout=log, stderr=log)

    def ready():
        for _ in range(240):
            try:
                h = json.loads(urllib.request.urlopen(  # nosec B310 - loopback health check on the port this script just started
                    "http://127.0.0.1:%d/health" % a.port, timeout=1).read())
                if h.get("filler_ready"):
                    return True
            except Exception:
                pass
            if srv.poll() is not None:
                return False
            time.sleep(0.5)
        return False

    results = {"profile": prof,
               "cap": {"gb": a.cap_gb, "mechanism": mechanism},
               "threads": a.threads, "below_floor_machine": below,
               "thresholds": {"screen_perception_s": MAX_SCREEN_PERCEPTION_S,
                              "first_audio_s": MAX_FIRST_AUDIO_S,
                              "first_chat_token_s": MAX_FIRST_CHAT_TOKEN_S},
               "models": {}, "perception": {}, "behaviour": {}}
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
            speech_rss = rss_mb(srv.pid)
            results["models"]["nabra-82m-ar"] = {
                "peak_rss_mb": speech_rss,
                "first_audio_s": sp["ttfa"], "seconds": sp["total"],
                "audio_seconds": round(audio_s, 2),
                "real_time_factor": round(sp["total"] / audio_s, 2) if audio_s else None,
                "verdict": verdict(speech_rss, a.cap_gb, False,
                                   sp["ttfa"] > MAX_FIRST_AUDIO_S),
            }

            # --- perception paths -----------------------------------------
            from PIL import Image
            full = ocr_post(a.port, a.image)
            full_rss = rss_mb(srv.pid)
            results["models"]["waraqa-v1-int8"] = {
                "peak_rss_mb": full_rss, "seconds": full["total"],
                "verdict": verdict(full_rss, a.cap_gb, False, False),
            }

            # the floor of the path: what the OCR call costs before it reads
            # anything, measured on a 16x16 crop
            tiny = os.path.join(tempfile.gettempdir(), "tiny.png")
            Image.open(a.image).crop((0, 0, 16, 16)).save(tiny)
            floor_cost = ocr_post(a.port, tiny, latin_pass=False)

            region = {"measured": False}
            if os.path.exists(a.changed_image):
                ia = Image.open(a.image)
                ib = Image.open(a.changed_image)
                box = changed_bbox(ia, ib)
                if box:
                    crop_path = os.path.join(tempfile.gettempdir(), "region.png")
                    ib.crop(box).save(crop_path)
                    r = ocr_post(a.port, crop_path, latin_pass=False)
                    region = {"measured": True, "bbox": box,
                              "seconds": r["total"],
                              "fraction_of_screen": round(
                                  ((box[2] - box[0]) * (box[3] - box[1]))
                                  / float(ia.width * ia.height), 4)}

            a11y_ms, a11y_note = a11y_lookup_ms(a.a11y_xml, a.a11y_control)

            results["perception"] = {
                "accessibility_tree_ms": a11y_ms,
                "accessibility_note": a11y_note,
                "changed_region": region,
                "full_screen_s": full["total"],
                "path_floor_s": floor_cost["total"],
                "note": ("accessibility timing excludes the platform dump call, "
                         "which is the dominant cost on a device and cannot be "
                         "measured on a machine with no device attached; "
                         "full-screen OCR is the cold-start path and is not "
                         "part of the instant-vision verdict"),
            }

            chat = post(a.port, "/v1/chat/completions",
                        {"model": "m", "messages": [{"role": "user",
                                                     "content": "مرحبا"}]})
            body = chat["body"].decode("utf-8", "replace")
            results["behaviour"] = {
                "hear": "fail (no ASR model on this machine)",
                "see": ("pass" if (region.get("measured") and
                                   region["seconds"] <= MAX_SCREEN_PERCEPTION_S)
                        else "fail (changed-region read is %.2f s, the instant "
                             "line is %.2f s)"
                        % (region.get("seconds", 0), MAX_SCREEN_PERCEPTION_S)
                        if region.get("measured")
                        else "fail (no changed-region measurement)"),
                "think_answer": ("fail (no writer model on this machine; the "
                                 "chat endpoint is a placeholder)"
                                 if "placeholder" in body else
                                 "pass" if chat["ttfa"] <= MAX_FIRST_CHAT_TOKEN_S
                                 else "fail (first token %.2f s)" % chat["ttfa"]),
                "speak": ("pass" if results["models"]["nabra-82m-ar"]["verdict"] == "runs"
                          else "fail (first audio %.2f s, the instant line is "
                               "%.2f s; the cached filler leaves in 1.4 ms and "
                               "covers the gap, the model does not get faster)"
                          % (sp["ttfa"], MAX_FIRST_AUDIO_S)),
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

    print("\n## floor verdict per model")
    print("| model | peak RSS MB | first audio s | full-screen s | verdict |")
    print("| --- | ---: | ---: | ---: | --- |")
    n = results["models"].get("nabra-82m-ar", {})
    w = results["models"].get("waraqa-v1-int8", {})
    print("| nabra-82m-ar | %s | %s | - | **%s** |"
          % (n.get("peak_rss_mb", "-"), n.get("first_audio_s", "-"),
             n.get("verdict", "-")))
    print("| waraqa-v1-int8 | %s | - | %s | **%s** |"
          % (w.get("peak_rss_mb", "-"), w.get("seconds", "-"),
             w.get("verdict", "-")))

    p = results["perception"]
    print("\n## perception paths (instant vision is decided on the first two)")
    print("| path | seconds | note |")
    print("| --- | ---: | --- |")
    print("| accessibility tree | %s ms | %s |"
          % (p.get("accessibility_tree_ms"), p.get("accessibility_note", "")))
    if p.get("changed_region", {}).get("measured"):
        print("| changed region OCR | %.3f | %.1f%% of the screen |"
              % (p["changed_region"]["seconds"],
                 100 * p["changed_region"]["fraction_of_screen"]))
    else:
        print("| changed region OCR | - | no changed image provided |")
    print("| full-screen OCR (cold start, not perception) | %s | |"
          % p.get("full_screen_s", "-"))
    print("| path floor (call cost before reading anything) | %s | |"
          % p.get("path_floor_s", "-"))

    print("\n## floor behaviour")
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
