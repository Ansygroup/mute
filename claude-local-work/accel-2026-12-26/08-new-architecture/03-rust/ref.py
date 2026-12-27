#!/usr/bin/env python3
"""Optimized Python reference, same semantics as the Rust mute-pack slice.

C-speed primitives (str.translate, regex findall, set/Counter-style
counting) rather than a per-character loop, so the benchmark is not a
strawman. Integer scoring, identical output required.
"""
import re
import struct
import sys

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


def terms(text):
    return TOKEN.findall(text.lower().translate(TABLE))


def main():
    lines = sys.stdin.read().split("\n")
    budget = int(lines[0].strip())
    query = list(dict.fromkeys(terms(lines[1] if len(lines) > 1 else "")))
    chunks, cur = [[]], None
    for line in lines[2:]:
        if line == "===DOC===":
            chunks.append([])
        else:
            chunks[-1].append(line)
    docs = []
    df = [0] * len(query)
    for cid, chunk_lines in enumerate(chunks):
        ts = terms("\n".join(chunk_lines))
        tf = [ts.count(q) for q in query]
        for i, n in enumerate(tf):
            if n:
                df[i] += 1
        tokens = sum(max(1, (len(t) + 3) // 4) for t in ts)
        docs.append((cid, set(ts), tf, tokens))
    n = len(docs)
    ranked = []
    for cid, term_set, tf, tokens in docs:
        score = 0
        for i, f in enumerate(tf):
            if f:
                score += (f * 1000 // (f + 2)) * ((n + 1) * 1000 // (df[i] + 1)) // 1000
        if score > 0:
            ranked.append((-score, cid, term_set, tokens))
    ranked.sort(key=lambda r: (r[0], r[1]))
    picks, picked_sets, used = [], [], 0
    for neg_score, cid, term_set, tokens in ranked:
        if used + tokens > budget:
            continue
        dup = False
        for other in picked_sets:
            inter = len(term_set & other)
            union = len(term_set) + len(other) - inter
            if inter and inter * 5 >= union * 4:
                dup = True
                break
        if dup:
            continue
        used += tokens
        picked_sets.append(term_set)
        picks.append((cid, -neg_score, tokens))
    h = 0xCBF29CE484222325
    for cid, score, tokens in picks:
        print(f"pick id={cid} score={score} tokens={tokens}")
        for b in struct.pack("<QQQ", cid, score, tokens):
            h = ((h ^ b) * 0x100000001B3) & ((1 << 64) - 1)
    print(f"picked={len(picks)} total_tokens={used} checksum={h:016x}")


if __name__ == "__main__":
    main()
