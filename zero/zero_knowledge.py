"""Original Zero knowledge-compile idea trial. No external code/skills copied.
Compile own markdown reports into: root index + linked notes with provenance,
extracted decision rules / anti-patterns, rights gate, BM25 retrieval.
Measures context bytes (index + top-2 notes) vs raw corpus on real questions.
"""
import hashlib, json, math, re, time
from collections import Counter
from pathlib import Path

ROOT = Path.home() / "workspace"
SOURCES = [
    ("zero/ZERO-REAL-TEST.md", ROOT/"zero-real-test/ZERO-REAL-TEST.md", "own-internal"),
    ("zero/ZERO-DEVELOP.md", ROOT/"zero-develop/ZERO-DEVELOP.md", "own-internal"),
    ("mute-phone/APPROVED-CHAT.md", ROOT/"mute-phone-approved-chat/APPROVED-CHAT.md", "own-internal"),
    ("mute-phone/APPROVED-SMOKE.md", ROOT/"mute-phone-approved-smoke/APPROVED-SMOKE.md", "own-internal"),
    ("zero/HAEMOGLOBIN-IDEA.md", ROOT/"zero-haemoglobin-idea/HAEMOGLOBIN-IDEA.md", "own-internal"),
]
TOK = re.compile(r"[a-z0-9\u0600-\u06FF]+")
def toks(s): return TOK.findall(s.lower())

def compile_vault(sources):
    notes, refused = [], []
    for name, path, licence in sources:
        if not licence:  # rights gate: unknown licence = refuse, never redistribute
            refused.append(name); continue
        if not path.exists():
            refused.append(name + " (missing)"); continue
        raw = path.read_bytes(); text = raw.decode("utf-8", "replace")
        sha = hashlib.sha256(raw).hexdigest()[:12]
        sections = re.split(r"\n(?=#{1,3} )", text)
        for i, sec in enumerate(sections):
            sec = sec.strip()
            if len(sec) < 80: continue
            title = sec.splitlines()[0].lstrip("# ").strip()[:80] or name
            rules = [l.strip("- *") for l in sec.splitlines()
                     if re.search(r"\b(must|never|only|without|بدون|مو|لا)\b", l, re.I) and 20 < len(l) < 220][:4]
            notes.append({"id": f"{name}#{i}", "title": title, "source": name,
                          "sha": sha, "licence": licence, "verified": "2026-12-30",
                          "supersedes": None, "rules": rules, "text": sec})
    index = "\n".join(f"- [{n['title']}] -> {n['id']} ({n['licence']}, sha {n['sha']})" for n in notes)
    return notes, index, refused

def bm25(notes, query, k=2):
    docs = [Counter(toks(n["title"] + " " + n["text"])) for n in notes]
    N = len(docs); avg = sum(sum(d.values()) for d in docs) / max(N, 1)
    df = Counter()
    for d in docs:
        for t in d: df[t] += 1
    scored = []
    for n, d in zip(notes, docs):
        s = 0.0; dl = sum(d.values())
        for t in set(toks(query)):
            if t not in d: continue
            idf = math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5))
            s += idf * d[t] * 2.2 / (d[t] + 1.2 * (0.25 + 0.75 * dl / avg))
        scored.append((s, n))
    return [n for s, n in sorted(scored, key=lambda x: -x[0])[:k] if s > 0]

QUESTIONS = [  # (question, expected source substring) - real facts from the reports
    ("zero routing 24 dialect design profile box", "ZERO-DEVELOP"),
    ("arabic voice wer egyptian 0.83", "ZERO-REAL-TEST"),
    ("approved chat simple rounded box names below no small profiles", "APPROVED-CHAT"),
    ("smoke frame 1.0 cm blue dot earpiece outside", "APPROVED-SMOKE"),
    ("haemoglobin rust rewrite joke blood wrapper", "HAEMOGLOBIN"),
    ("safety publish delete danger gate confirm", "ZERO-DEVELOP"),
    ("context index saved query 0.023ms", "ZERO-DEVELOP"),
    ("mascot gif soft comedic no headphones blink", "APPROVED-CHAT"),
    ("held-out generative skill replies escalate", "ZERO-DEVELOP"),
    ("bootstrap blood compiler falls rust fallback", "HAEMOGLOBIN"),
]

if __name__ == "__main__":
    t0 = time.perf_counter()
    notes, index, refused = compile_vault(SOURCES + [("unknown-book.pdf", ROOT/"nope.pdf", None)])
    build_ms = (time.perf_counter() - t0) * 1000
    raw_bytes = sum(p.stat().st_size for _, p, _ in SOURCES if p.exists())
    hits = top1 = 0; ctx = []
    for q, expect in QUESTIONS:
        t = time.perf_counter(); got = bm25(notes, q); ms = (time.perf_counter() - t) * 1000
        ctx.append(len(index.encode()) + sum(len(g["text"].encode()) for g in got))
        if any(expect in g["source"] for g in got): hits += 1
        if got and expect in got[0]["source"]: top1 += 1
    rules = sum(len(n["rules"]) for n in notes)
    out = {"sources": len(SOURCES), "raw_bytes": raw_bytes, "notes": len(notes),
           "index_bytes": len(index.encode()), "rules_extracted": rules,
           "refused_unknown_licence": refused, "build_ms": round(build_ms, 2),
           "questions": len(QUESTIONS), "hit_top2": hits, "hit_top1": top1,
           "context_bytes_median": sorted(ctx)[len(ctx)//2],
           "context_vs_raw_x": round(raw_bytes / max(sorted(ctx)[len(ctx)//2], 1), 1)}
    print(json.dumps(out, ensure_ascii=False, indent=1))
    Path(__file__).with_name("results.json").write_text(json.dumps(out, indent=1))
