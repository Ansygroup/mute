#!/usr/bin/env python3
"""Lahgtna (chatterbox) on a machine with the RAM to hold it.

This is the model that mattered and that we never heard: 3.21 GB of fp32
weights (t3_mtl23ls_v2.safetensors 2.14 GB + s3gen.pt 1.06 GB) against a
development box with 1.99 GB of RAM, where it was killed by the OOM killer at
1,764 MiB before it finished loading. On a 16 GB runner it should load, and the
point of this script is to come back with a wav he can actually listen to.

Measured per sentence: wall seconds, audio seconds, real-time factor, peak RSS.
The model files are hashed and printed before any timing.

Usage:
    python3 bench/lahgtna_bench.py --out-dir lahgtna-out
"""
import argparse
import hashlib
import json
import os
import sys
import time

REPO = "oddadmix/lahgtna-chatterbox-v0"
# Pinned to the repo's commit, in bench/lahgtna-revision.txt, read from
# https://huggingface.co/api/models/oddadmix/lahgtna-chatterbox-v0 on 2026-12-31. A branch name
# here would let the weights change under the workflow's cache key, which is built from
# `model_revision`: the key and the bytes would then disagree and every number from a cached
# run would be a number about different weights.
def _revision():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "lahgtna-revision.txt")
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#"):
                return line
    raise SystemExit("bench/lahgtna-revision.txt holds no revision")


REVISION = _revision()
# exactly the files ChatterboxMultilingualTTS.from_local reads, plus tokenizers
FILES = ["t3_mtl23ls_v2.safetensors", "s3gen.pt", "ve.pt", "conds.pt",
         "tokenizer.json", "mtl_tokenizer.json",
         "grapheme_mtl_merged_expanded_v1.json", "Cangjie5_TC.json"]

SENTENCES = {
    "eg_plain": "ازايك يا احمد انت فين دلوقتي",
    "eg_latin": "افتح الـ Notes وهات اللي في القايمة",
}


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()[:32]


def peak_rss_mb():
    try:
        with open("/proc/self/status") as f:
            for line in f:
                if line.startswith("VmHWM:"):
                    return round(int(line.split()[1]) / 1024, 1)
    except OSError:
        pass
    return 0.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", default="lahgtna-out")
    ap.add_argument("--models", default="lahgtna-weights")
    ap.add_argument("--sentences", default="eg_plain,eg_latin")
    ap.add_argument("--dry-run", action="store_true",
                    help="download, hash and print the file table, then stop "
                         "without importing torch or loading the model")
    a = ap.parse_args()
    os.makedirs(a.out_dir, exist_ok=True)

    from huggingface_hub import hf_hub_download

    paths = {}
    for name in FILES:
        p = hf_hub_download(REPO, name, revision=REVISION, local_dir=a.models)
        paths[name] = p

    print("## Lahgtna model files at %s@%s" % (REPO, REVISION[:12]))
    print("| file | bytes | sha256 |")
    print("| --- | ---: | --- |")
    total = 0
    for name, p in paths.items():
        n = os.path.getsize(p)
        total += n
        print("| %s | %d | `%s` |" % (name, n, sha256(p)))
    print("\ntotal %.2f GB across %d files\n" % (total / 1e9, len(paths)))

    if a.dry_run:
        print("dry run: files verified, model not loaded")
        return 0

    import numpy as np
    import soundfile as sf
    import torch
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS

    t0 = time.time()
    model = ChatterboxMultilingualTTS.from_local(a.models, device="cpu")
    load_s = time.time() - t0
    print("loaded in %.1f s, peak RSS %.0f MB" % (load_s, peak_rss_mb()))

    results = {"repo": REPO, "load_seconds": round(load_s, 1),
               "peak_rss_after_load_mb": peak_rss_mb(), "sentences": {}}
    for key in [k.strip() for k in a.sentences.split(",") if k.strip()]:
        text = SENTENCES[key]
        t0 = time.time()
        wav = model.generate(text, language_id="ar", repetition_penalty=2.0)
        wall = time.time() - t0
        if hasattr(wav, "detach"):
            wav = wav.detach().cpu().numpy()
        wav = np.asarray(wav).squeeze()
        sr = 24000
        out = os.path.join(a.out_dir, "lahgtna_%s.wav" % key)
        sf.write(out, wav, sr)
        audio_s = len(wav) / sr
        results["sentences"][key] = {
            "text": text, "wall_s": round(wall, 2),
            "audio_s": round(audio_s, 2),
            "real_time_factor": round(wall / audio_s, 2) if audio_s else None,
            "peak_rss_mb": peak_rss_mb(), "wav": out,
        }
        print("| %s | %.1f s wall | %.1f s audio | RTF %.2f | peak RSS %.0f MB | %s"
              % (key, wall, audio_s, wall / audio_s if audio_s else 0,
                 peak_rss_mb(), out))

    print("\n| sentence | wall s | audio s | RTF | peak RSS MB |")
    print("| --- | ---: | ---: | ---: | ---: |")
    for k, r in results["sentences"].items():
        print("| %s | %.1f | %.1f | %.2f | %.0f |"
              % (k, r["wall_s"], r["audio_s"], r["real_time_factor"] or 0,
                 r["peak_rss_mb"]))

    with open(os.path.join(a.out_dir, "lahgtna-results.json"), "w") as f:
        json.dump(results, f, ensure_ascii=False, indent=1)
    print("\nwrote %s" % os.path.join(a.out_dir, "lahgtna-results.json"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
