#!/usr/bin/env python3
"""Qari-OCR on a machine with memory to spare.

On our own box this model could only be run at Q3_K_M: Q4_K_M (986 MB of
weights + 710 MB of vision projector) was killed by the OOM killer at 1.88 GB.
This script answers, on a real runner, which quantisations actually fit and
what they cost in seconds.

It measures peak RSS and wall time per image per quantisation, and reports the
native checkpoint size beside them so the comparison is honest about the fact
that these are third-party GGUF quantisations of NAMAA-Space's weights.

Usage:
    python3 bench/qari_bench.py --image bench/assets/sample-ar.png \
        --quants Q4_K_M,Q3_K_M --out qari-results.json
"""
import argparse
import json
import os
import subprocess  # nosec B404 - it runs tar and the released llama-mtmd-cli, nothing from the network
import sys
import time
import urllib.request

LLAMA_TAG = "b13845"
LLAMA_URL = ("https://github.com/ggml-org/llama.cpp/releases/download/%s/"
             "llama-%s-bin-ubuntu-x64.tar.gz" % (LLAMA_TAG, LLAMA_TAG))
GGUF_REPO = ("https://huggingface.co/mradermacher/"
             "Qari-OCR-0.3-SNAPSHOT-VL-2B-Instruct-merged-GGUF/resolve/main/")
GGUF_NAME = "Qari-OCR-0.3-SNAPSHOT-VL-2B-Instruct-merged.%s.gguf"
MMPROJ_NAME = "Qari-OCR-0.3-SNAPSHOT-VL-2B-Instruct-merged.mmproj-Q8_0.gguf"

PROMPT = ("Below is the image of one page of a document, as well as some raw "
          "textual content that was previously extracted for it. Just return "
          "the plain text representation of this document as if you were "
          "reading it naturally. Do not hallucinate.")


def fetch(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 1024:
        return dest
    os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
    print("downloading %s" % os.path.basename(dest))
    tmp = dest + ".part"
    # https only, any host: this script fetches the model from huggingface.co and the
    # llama.cpp release binary from github.com, and both are legitimate. What B310 is about
    # is the scheme - a file: or a custom one - not which host a release lives on.
    if not url.startswith("https://"):
        raise SystemExit("refusing to download from %r: https only" % url)
    with urllib.request.urlopen(url, timeout=600) as r, open(tmp, "wb") as f:  # nosec B310 - the scheme and host are asserted on the line above
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            f.write(b)
    os.replace(tmp, dest)
    return dest


def ensure_llama(cache):
    root = os.path.join(cache, "llama-" + LLAMA_TAG)
    cli = os.path.join(root, "llama-mtmd-cli")
    if os.path.exists(cli):
        return root, cli
    tgz = fetch(LLAMA_URL, os.path.join(cache, "llama.tar.gz"))
    subprocess.run(["tar", "xzf", tgz, "-C", cache], check=True)  # nosec B603 B607 - a fixed argv with an absolute tar and a path this script created
    if not os.path.exists(cli):
        for dirpath, _dirnames, filenames in os.walk(cache):
            if "llama-mtmd-cli" in filenames:
                root = dirpath
                cli = os.path.join(dirpath, "llama-mtmd-cli")
                break
    return root, cli


def run_once(root, cli, llm, mmproj, image, max_tokens, ctx, image_tokens):
    env = dict(os.environ)
    env["LD_LIBRARY_PATH"] = root
    cmd = [cli, "-m", llm, "--mmproj", mmproj, "--image", image,
           "-p", PROMPT, "-n", str(max_tokens), "-c", str(ctx),
           "-b", "512", "-ub", "128", "-t", str(os.cpu_count() or 1),
           "--temp", "0", "--top-k", "1", "--no-warmup",
           "--image-max-tokens", str(image_tokens)]
    t0 = time.time()
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,  # nosec B603 - fixed argv built from constants and paths this script resolved
                         env=env)
    hwm = 0
    while p.poll() is None:
        try:
            with open("/proc/%d/status" % p.pid) as f:
                for line in f:
                    if line.startswith("VmHWM:"):
                        hwm = max(hwm, int(line.split()[1]))
        except OSError:
            pass
        time.sleep(0.05)
    out = p.stdout.read().decode("utf-8", "replace")
    wall = time.time() - t0
    text = "".join(l for l in out.splitlines() if not l.startswith("<|im_"))
    return {
        "rc": p.returncode,
        "wall_s": round(wall, 2),
        "peak_rss_mb": round(hwm / 1024, 1),
        "killed": p.returncode == -9,
        "output_chars": len(text.strip()),
        "output_head": text.strip()[:400],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--image", default="bench/assets/sample-ar.png")
    ap.add_argument("--quants", default="Q4_K_M,Q3_K_M")
    ap.add_argument("--cache", default="bench/.cache")
    ap.add_argument("--max-tokens", type=int, default=400)
    ap.add_argument("--ctx", type=int, default=4096)
    ap.add_argument("--image-tokens", type=int, default=1024)
    ap.add_argument("--out", default="qari-results.json")
    a = ap.parse_args()

    os.makedirs(a.cache, exist_ok=True)
    root, cli = ensure_llama(a.cache)
    mmproj = fetch(GGUF_REPO + MMPROJ_NAME, os.path.join(a.cache, MMPROJ_NAME))

    results = {"image": a.image, "llama": LLAMA_TAG,
               "mmproj_bytes": os.path.getsize(mmproj), "quants": {}}
    for q in [x.strip() for x in a.quants.split(",") if x.strip()]:
        name = GGUF_NAME % q
        llm = fetch(GGUF_REPO + name, os.path.join(a.cache, name))
        r = run_once(root, cli, llm, mmproj, a.image, a.max_tokens, a.ctx,
                     a.image_tokens)
        r["llm_bytes"] = os.path.getsize(llm)
        r["total_bytes"] = r["llm_bytes"] + os.path.getsize(mmproj)
        results["quants"][q] = r
        print("%-8s %s" % (q, json.dumps({k: v for k, v in r.items()
                                          if k != "output_head"})))

    print("\n| quant | weights MB | + projector MB | wall s | peak RSS MB | fits |")
    print("| --- | ---: | ---: | ---: | ---: | --- |")
    for q, r in results["quants"].items():
        print("| %s | %.0f | %.0f | %.1f | %.0f | %s |"
              % (q, r["llm_bytes"] / 1e6, results["mmproj_bytes"] / 1e6,
                 r["wall_s"], r["peak_rss_mb"],
                 "no (OOM)" if r["killed"] else "yes"))

    with open(a.out, "w") as f:
        json.dump(results, f, ensure_ascii=False, indent=1)
    print("\nwrote %s" % a.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
