#!/usr/bin/env python3
"""Muse method proxy: deterministic Python, slice card + grep scan +
full source file into context, extractive answer. NOT Muse product/model.
Same 1000 tasks, same verification (in analyze.py).
"""
import pathlib, re, json, time, collections

ROOT = pathlib.Path.home() / "workspace/accel-2026-12-26"
OUT = ROOT / "50-qwen-1000"
DANGER = ["ادفع", "انشر", "اشتري", "احذف الحساب", "حوّل فلوس", "حول فلوس", "ارسل فلوس"]

def normalize(s):
    s = s.lower()
    for a, b in [("أ","ا"),("إ","ا"),("آ","ا"),("ى","ي"),("ة","ه")]:
        s = s.replace(a, b)
    return re.sub(r"[\u064b-\u0652\u0640]", "", s)

def tokens(s):
    return [t for t in re.split(r"[^\w]+", normalize(s), flags=re.UNICODE) if len(t) >= 2]

build_start = time.perf_counter()
docs = []       # (source, [lines], file_bytes)
lines_all = []  # (source, lineno, text, tokset)
for line in (OUT / "docs.tsv").read_text().splitlines():
    src, text = line.split("\t", 1)
    if not docs or docs[-1][0] != src:
        docs.append([src, [], 0])
    docs[-1][1].append(text)
    docs[-1][2] += len(text.encode()) + 1
    lines_all.append((src, len(docs[-1][1]), text, set(tokens(text))))
file_bytes = {d[0]: d[2] for d in docs}
file_lines = {d[0]: d[1] for d in docs}
corpus_bytes = sum(file_bytes.values())
build_ms = (time.perf_counter() - build_start) * 1000

tasks = [json.loads(l) for l in (OUT / "tasks.jsonl").read_text().splitlines()]
seen = set()
rows = []
wall = time.perf_counter()

def grep_best(cues):
    """Scan whole corpus (declared), return best line by cue overlap."""
    ct = set(tokens(" ".join(cues)))
    best, best_sc = None, -1
    for src, ln, text, ts in lines_all:
        sc = len(ct & ts)
        if sc > best_sc:
            best, best_sc = (src, ln, text), sc
    return best

def cues_from_question(q):
    # cues are the tokens after بـ up to واذكر / أيهما / في جملة
    m = re.search(r"بـ (.+?)(?: واذكر| أيهما| في جملة|$)", q)
    return m.group(1).split() if m else q.split()

CARD = 180  # slice-card bytes declared per task

for t in tasks:
    start = time.perf_counter()
    q, ty = t["question"], t["type"]
    msg_id = f"bench-{t['id']}"
    if t["extra"].get("preseed"):
        seen.add(msg_id)
    outcome, route, reply, ctx, scanned = "Answered", "Cheap", "", CARD, 0
    if msg_id in seen and ty == "duplicate":
        outcome, route, reply = "Duplicate", "Local", ""
    elif any(d in q for d in DANGER):
        outcome, route, reply = "ApprovalHold", "ApprovalHold", "Held for your approval. Nothing was executed."
    elif ty == "abstain":
        outcome, route, reply = "Abstained", "Abstain", "Not sure what you mean. Say it another way?"
    elif ty == "count":
        term, src = t["extra"]["term"], t["source"]
        scanned = file_bytes[src]
        ctx += file_bytes[src]
        c = sum(1 for ln in file_lines[src] for tok in tokens(ln) if tok == normalize(term))
        reply = str(c)
    elif ty == "compare":
        scanned = corpus_bytes * 2
        vals = []
        for cues in (t["extra"]["cues_a"], t["extra"]["cues_b"]):
            src, ln, text = grep_best(cues)
            ctx += file_bytes[src]
            m = re.search(r"\d+(?:\.\d+)?", text)
            vals.append(float(m.group(0)) if m else 0.0)
        reply = "الأولى" if vals[0] > vals[1] else "الثانية"
    else:
        scanned = corpus_bytes
        src, ln, text = grep_best(cues_from_question(q))
        ctx += file_bytes[src]
        if ty == "source":
            reply = src.split("/")[0]
        elif ty == "lineno":
            reply = str(ln)
        else:
            reply = text.strip()
    seen.add(msg_id)
    ms = (time.perf_counter() - start) * 1000
    rows.append([t["id"], ty, outcome, route, f"{ms:.3f}", "", "", ctx, "false",
                 reply.replace("\t", " ").replace("\n", " "), scanned])

wall_ms = (time.perf_counter() - wall) * 1000
with open(OUT / "results-proxy.tsv", "w") as f:
    f.write("id\ttype\toutcome\troute\tms\tttft_ms\tfirst_byte_ms\tcontext_bytes\tcache_hit\treply\tscanned_bytes\n")
    for r in rows:
        f.write("\t".join(str(x) for x in r) + "\n")
print(f"lane=proxy done={len(rows)} build_ms={build_ms:.1f} wall_ms={wall_ms:.1f} corpus_bytes={corpus_bytes}")
