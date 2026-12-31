#!/usr/bin/env python3
"""Put the models where bench/server.py expects to find them.

Everything lands under bench/ so the actions/cache step can cache it in one
place, and the sizes and hashes are printed so a run always records exactly
which weights it measured.
"""
import hashlib
import os
import sys
import tarfile
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))

NABRA = "oddadmix/Nabra-82M-v0.1"
NABRA_FILES = ["kokoro_arabic.pth", "af_msa.pt", "config.json"]
G2P_URL = ("https://gist.githubusercontent.com/Oddadmix/"
           "dc699f7942a9516ce29d4842c7aed756/raw/"
           "827b541c892a862f9ef3b44006a6e27b100d1bdd/arabic_g2p.py")

WARAQA_TAG = "v0.1.1"
WARAQA_URL = ("https://github.com/ieasybooks/waraqa-rs/releases/download/%s/"
              "waraqa-%s-x86_64-unknown-linux-gnu.tar.gz"
              % (WARAQA_TAG, WARAQA_TAG))
WARAQA_MODELS = "https://huggingface.co/ieasybooks-org/waraqa/resolve/main/"
WARAQA_FILES = {"models/v1-int8.onnx": "v1-int8.onnx",
                "book/lines.onnx": "lines.onnx"}


def fetch(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 1024:
        return dest
    os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
    print("fetching %s" % os.path.basename(dest))
    tmp = dest + ".part"
    req = urllib.request.Request(url, headers={"User-Agent": "mute-bench"})
    with urllib.request.urlopen(req, timeout=900) as r, open(tmp, "wb") as f:
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            f.write(b)
    os.replace(tmp, dest)
    return dest


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()[:16]


def main():
    models_dir = os.path.join(HERE, "models")
    for name in NABRA_FILES:
        fetch("https://huggingface.co/%s/resolve/main/%s" % (NABRA, name),
              os.path.join(models_dir, name))
    fetch(G2P_URL, os.path.join(HERE, "arabic_g2p.py"))

    bin_dir = os.path.join(HERE, "waraqa-%s-x86_64-unknown-linux-gnu" % WARAQA_TAG)
    cli = os.path.join(bin_dir, "waraqa")
    if not os.path.exists(cli):
        tgz = fetch(WARAQA_URL, os.path.join(HERE, "waraqa.tar.gz"))
        with tarfile.open(tgz) as t:
            t.extractall(HERE)
    os.chmod(cli, 0o755)

    cache_dir = os.path.join(HERE, "cache", "waraqa", "v1-int8")
    for src, dst in WARAQA_FILES.items():
        fetch(WARAQA_MODELS + src, os.path.join(cache_dir, dst))
    # the waraqa binary verifies the size of the file it expects to find
    link = os.path.join(cache_dir, "v1.onnx")
    if not os.path.exists(link):
        os.link(os.path.join(cache_dir, "v1-int8.onnx"), link)

    print("\n| model file | bytes | sha256 |")
    print("| --- | ---: | --- |")
    paths = [os.path.join(models_dir, n) for n in NABRA_FILES]
    paths.append(cli)
    paths += [os.path.join(cache_dir, d) for d in WARAQA_FILES.values()]
    for path in paths:
        print("| %s | %d | `%s` |" % (os.path.basename(path),
                                      os.path.getsize(path), sha(path)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
