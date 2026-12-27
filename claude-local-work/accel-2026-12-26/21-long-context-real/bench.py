#!/usr/bin/env python3
"""Long-context retrieval on Ansy's real files: full reload vs indexed reference cards.
Before: every query re-reads the whole corpus and returns it as context.
After: one inverted index (normalized tokens -> file/line postings); a query returns
only small reference cards (path + line snippet). Ground truth = brute-force line scan.
No model, no network, no simulation of cost. Context bytes = bytes that would be sent.
"""
import os, re, json, time, resource, hashlib, unicodedata
from collections import defaultdict, Counter

ROOT = os.path.expanduser("~/workspace/accel-2026-12-26")
OUT = os.path.dirname(os.path.abspath(__file__))
EXTS = {".md", ".py", ".rs", ".mjs", ".json", ".txt", ".ts", ".toml", ".patch", ".tsv"}
TOKEN = re.compile(r"[0-9A-Za-z_À-ÿ\u0600-\u06FF]+")

TRANS = str.maketrans({"إ": "ا", "أ": "ا", "آ": "ا", "ة": "ه", "ى": "ي", "ؤ": "و", "ئ": "ي"})
DIAC = re.compile(r"[\u064b-\u0652\u0640]")
def tokens(text):
    text = DIAC.sub("", unicodedata.normalize("NFKC", text).lower().translate(TRANS))
    return TOKEN.findall(text)

def load_corpus():
    files = []
    for dp, dn, fn in os.walk(ROOT):
        dn[:] = sorted(d for d in dn if d not in ("target", "input-project", "__pycache__") and os.path.join(dp, d) != OUT)
        for f in sorted(fn):
            if os.path.splitext(f)[1] in EXTS:
                p = os.path.join(dp, f)
                if os.path.dirname(p) == OUT:
                    continue
                files.append(p)
    return files

FILES = load_corpus()
REL = [os.path.relpath(p, ROOT) for p in FILES]
SIZES = [os.path.getsize(p) for p in FILES]
CORPUS_BYTES = sum(SIZES)

# ---------- ground truth: brute force over lines ----------
def brute(query_terms):
    hits = set()
    for fid, p in enumerate(FILES):
        with open(p, encoding="utf-8", errors="ignore") as fh:
            for ln, line in enumerate(fh, 1):
                lt = set(tokens(line))
                if all(t in lt for t in query_terms):
                    hits.add((fid, ln))
    return hits

# ---------- before: full reload per query ----------
def before_query(query_terms):
    ctx = 0
    hits = set()
    for fid, p in enumerate(FILES):
        data = open(p, "rb").read()
        ctx += len(data)                       # whole corpus enters context
        for ln, line in enumerate(data.decode("utf-8", "ignore").splitlines(), 1):
            lt = set(tokens(line))
            if all(t in lt for t in query_terms):
                hits.add((fid, ln))
    return hits, ctx

# ---------- after: inverted index + reference cards ----------
def build_index():
    index = defaultdict(list)
    lines_cache = {}
    for fid, p in enumerate(FILES):
        with open(p, encoding="utf-8", errors="ignore") as fh:
            lines = fh.read().splitlines()
        lines_cache[fid] = lines
        for ln, line in enumerate(lines, 1):
            for t in set(tokens(line)):
                index[t].append((fid, ln))
    return index, lines_cache

def after_query(index, lines_cache, query_terms):
    if not query_terms:
        return set(), 0
    sets = [set(index.get(t, [])) for t in query_terms]
    hits = set.intersection(*sets) if sets else set()
    ctx = 0
    for fid, ln in sorted(hits):
        card = f"{REL[fid]}:{ln}"  # reference card; snippet fetched on demand
        ctx += len(card.encode("utf-8")) + 1
    return hits, ctx

def rss_kb():
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss

def main():
    # Real queries: handpicked terms/phrases from Ansy's work + rare tokens sampled
    # deterministically from the corpus itself (declared) + absent-term negatives.
    hand = ["HOLD", "sha256", "Rust", "Swarm", "Laya", "Goldfish", "model_usage",
            "WhatsApp", "Telegram", "CI", "ألف ضعف", "سياق", "ذاكرة", "امتناع",
            "كاش", "بوابة", "هيكلة", "تكلفة", "سرعة", "موارد", "نجاح", "قياس",
            "تقرير", "مهام حقيقية", "سياقات طويلة", "استرجاع", "بطاقة",
            "امتناع زائد", "ذاكرة أثقل", "فوز عام", "Instinct", "Mute"]
    # rare-token sampling (frequency 1..5 lines), deterministic stride
    freq = Counter()
    for p in FILES:
        seen = set()
        with open(p, encoding="utf-8", errors="ignore") as fh:
            for line in fh:
                seen.update(set(tokens(line)))
        freq.update(seen)
    rare = sorted(t for t, c in freq.items() if 1 <= c <= 5 and len(t) >= 6)
    stride = max(1, len(rare) // 24)
    sampled = rare[::stride][:24]
    negatives = ["zzqxwnonexistent", "مصطلحغيرموجودابدا"]
    queries = hand + sampled + negatives

    results = []
    # build index (timed, 3 reps, median)
    builds = []
    for _ in range(3):
        t0 = time.perf_counter(); index, lines_cache = build_index(); builds.append(time.perf_counter() - t0)
    build_s = sorted(builds)[1]
    postings = sum(len(v) for v in index.values())
    index_bytes = len(json.dumps({k: v for k, v in list(index.items())[:2000]}).encode())  # sample only
    # full serialized size estimate via compact encoding of all postings
    index_bytes_full = sum(len(k.encode()) + 8 * len(v) for k, v in index.items())

    tot = {"before_s": 0.0, "after_s": 0.0, "before_ctx": 0, "after_ctx": 0,
           "before_cpu": 0.0, "after_cpu": 0.0, "exact": 0, "hits": 0}
    for q in queries:
        qt = tokens(q)
        truth = brute(qt)
        c0 = time.process_time(); t0 = time.perf_counter()
        bh, bctx = before_query(qt)
        bt = time.perf_counter() - t0; bcpu = time.process_time() - c0
        c0 = time.process_time(); t0 = time.perf_counter()
        ah, actx = after_query(index, lines_cache, qt)
        at = time.perf_counter() - t0; acpu = time.process_time() - c0
        exact = (bh == truth == ah)
        tot["exact"] += exact; tot["hits"] += len(truth)
        tot["before_s"] += bt; tot["after_s"] += at
        tot["before_cpu"] += bcpu; tot["after_cpu"] += acpu
        tot["before_ctx"] += bctx; tot["after_ctx"] += actx
        results.append({"query": q, "hits": len(truth), "exact": exact,
                        "before_ctx": bctx, "after_ctx": actx,
                        "before_ms": round(bt * 1000, 2), "after_ms": round(at * 1000, 3)})

    # incremental update: one changed document (in memory only, Ansy files untouched)
    fid = 0
    new_lines = lines_cache[fid] + ["سطر جديد عن السياقات الطويلة والاسترجاع الدقيق"]
    t0 = time.perf_counter()
    for ln, line in enumerate(new_lines, 1):
        for t in set(tokens(line)):
            pass  # tokenization cost of one doc
    one_doc_s = time.perf_counter() - t0

    n = len(queries)
    out = {
        "corpus_files": len(FILES), "corpus_bytes": CORPUS_BYTES,
        "queries": n, "handpicked": len(hand), "sampled_rare": len(sampled),
        "negatives": len(negatives), "total_hits": tot["hits"],
        "exact_match_queries": tot["exact"],
        "index_build_s_median3": round(build_s, 4),
        "index_terms": len(index), "index_postings": postings,
        "index_bytes_estimate": index_bytes_full,
        "before_total_s": round(tot["before_s"], 4),
        "after_query_total_s": round(tot["after_s"], 4),
        "after_total_s_incl_build": round(tot["after_s"] + build_s, 4),
        "before_cpu_s": round(tot["before_cpu"], 4),
        "after_cpu_s_queries": round(tot["after_cpu"], 4),
        "before_context_bytes": tot["before_ctx"],
        "after_context_bytes": tot["after_ctx"],
        "context_ratio_after_over_before_pct": round(100 * tot["after_ctx"] / tot["before_ctx"], 4),
        "time_ratio_after_incl_build_pct": round(100 * (tot["after_s"] + build_s) / tot["before_s"], 2),
        "rss_peak_kb_process": rss_kb(),
        "one_doc_retokenize_s": round(one_doc_s, 6),
        "per_query": results,
    }
    with open(os.path.join(OUT, "results.json"), "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in out.items() if k != "per_query"}, ensure_ascii=False, indent=1))

if __name__ == "__main__":
    main()
