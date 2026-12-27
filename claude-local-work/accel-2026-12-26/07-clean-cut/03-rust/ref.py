#!/usr/bin/env python3
"""Optimized Python reference with the same semantics as the Rust slice.

Uses C-speed primitives (str.translate, regex findall, Counter) rather
than a per-character Python loop, so the benchmark is not a strawman.
Reads stdin, prints: total=<n> distinct=<n> checksum=<16 hex digits>
"""
import re
import sys
from collections import Counter

TABLE = {}
for cp in [0x0640, *range(0x064B, 0x0653), 0x0670]:
    TABLE[cp] = None
for src, dst in [
    (0x0622, 0x0627), (0x0623, 0x0627), (0x0625, 0x0627), (0x0671, 0x0627),
    (0x0649, 0x064A), (0x0626, 0x064A), (0x0629, 0x0647), (0x0624, 0x0648),
]:
    TABLE[src] = dst
for i in range(10):
    TABLE[0x0660 + i] = ord("0") + i
    TABLE[0x06F0 + i] = ord("0") + i

TOKEN = re.compile(r"[^\W_]+", re.UNICODE)
MASK = (1 << 64) - 1


def fnv1a(data: bytes) -> int:
    h = 0xCBF29CE484222325
    for b in data:
        h = ((h ^ b) * 0x100000001B3) & MASK
    return h


def main() -> None:
    text = sys.stdin.read().lower().translate(TABLE)
    counts = Counter(TOKEN.findall(text))
    checksum = sum(fnv1a(t.encode()) * n for t, n in counts.items()) & MASK
    print(f"total={sum(counts.values())} distinct={len(counts)} checksum={checksum:016x}")


if __name__ == "__main__":
    main()
