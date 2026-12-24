#!/usr/bin/env python3
"""Fetch a whisper.cpp speech model the image does not ship, and print where it landed.

The image ships the small model, because a 1.4 GiB model for a feature a task may never use is
most of the download a person waits for. A source that needs more accuracy runs
`mute-whisper-model medium` once; video-edit finds that file before the shipped one.
"""
import hashlib
import os
import sys
import urllib.request

# The same two hashes the image build checks, so a fetched model is pinned as tightly as a baked one.
MODELS = {
    'small': ('1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b', 487601967),
    'medium': ('6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208', 1533763059),
}
DIRECTORY = '/home/node/.local/share/whisper'


def main(argv):
    if len(argv) != 1 or argv[0] not in MODELS:
        print('usage: mute-whisper-model small|medium', file=sys.stderr)
        return 2
    name = argv[0]
    checksum, size = MODELS[name]
    path = os.path.join(DIRECTORY, 'ggml-%s.bin' % name)
    if os.path.exists(path) and os.path.getsize(path) == size:
        print(path)
        return 0
    os.makedirs(DIRECTORY, exist_ok=True)
    url = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-%s.bin' % name
    partial = path + '.part'
    digest = hashlib.sha256()
    print('fetching %s (%d MiB)' % (name, size // 1048576), file=sys.stderr)
    with urllib.request.urlopen(url, timeout=60) as response, open(partial, 'wb') as out:
        while True:
            chunk = response.read(1 << 20)
            if not chunk:
                break
            digest.update(chunk)
            out.write(chunk)
    if digest.hexdigest() != checksum:
        os.remove(partial)
        print('mute-whisper-model: the %s model did not match its pinned hash' % name, file=sys.stderr)
        return 1
    os.replace(partial, path)
    print(path)
    return 0


sys.exit(main(sys.argv[1:]))
