#!/usr/bin/env python3
"""Reference implementation of the mute-sweep semantics, written for
comparison/benchmarking only. Same contract: ASCII case-insensitive
literal patterns, each counted independently, greedy non-overlapping
within a pattern, optional word boundaries, binary files (NUL in the
first 8000 bytes) skipped, symlinks not followed, JSON on stdout.
"""
import argparse
import json
import os
import sys

WORD = set(b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_")


def count_in(data: bytes, patterns):
    lower = data.lower()
    counts = []
    for text, word in patterns:
        pat = text.lower().encode("ascii")
        n = 0
        i = 0
        while True:
            j = lower.find(pat, i)
            if j < 0:
                break
            if word:
                before_ok = j == 0 or data[j - 1] not in WORD
                after = j + len(pat)
                after_ok = after == len(data) or data[after] not in WORD
                if not (before_ok and after_ok):
                    i = j + 1
                    continue
            n += 1
            i = j + len(pat)
        counts.append(n)
    return counts


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", required=True)
    ap.add_argument("--pattern", action="append", default=[])
    ap.add_argument("--word-pattern", action="append", default=[])
    ap.add_argument("--exclude-dir", action="append", default=[])
    args = ap.parse_args()
    patterns = [(t, False) for t in args.pattern] + [
        (t, True) for t in args.word_pattern
    ]
    # NOTE: argument order between --pattern/--word-pattern is not kept;
    # the benchmark passes patterns in this same grouped order to both.
    hits = []
    scanned = binary = symlinks = 0
    for dirpath, dirnames, filenames in os.walk(args.root, followlinks=False):
        dirnames[:] = sorted(
            d
            for d in dirnames
            if d not in args.exclude_dir
            and not os.path.islink(os.path.join(dirpath, d))
        )
        for name in sorted(filenames):
            path = os.path.join(dirpath, name)
            if os.path.islink(path):
                symlinks += 1
                continue
            with open(path, "rb") as fh:
                data = fh.read()
            if b"\0" in data[:8000]:
                binary += 1
                continue
            scanned += 1
            counts = count_in(data, patterns)
            if any(counts):
                hits.append(
                    {
                        "path": os.path.relpath(path, args.root).replace(os.sep, "/"),
                        "counts": counts,
                    }
                )
    hits.sort(key=lambda h: h["path"])
    totals = [sum(h["counts"][i] for h in hits) for i in range(len(patterns))]
    json.dump(
        {
            "patterns": [
                {"text": t, "word": w, "total": totals[i]}
                for i, (t, w) in enumerate(patterns)
            ],
            "files_scanned": scanned,
            "binary_skipped": binary,
            "symlinks_skipped": symlinks,
            "files": hits,
        },
        sys.stdout,
        separators=(",", ":"),
    )
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
