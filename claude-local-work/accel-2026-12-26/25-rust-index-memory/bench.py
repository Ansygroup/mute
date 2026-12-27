#!/usr/bin/env python3
"""Index-memory play: Python in-memory inverted index vs original Rust
compact on-disk index (seek + read only needed postings), on Ansy's real
files. Same frozen corpus and same 58 queries as 21-long-context-real.
Success = exact (file,line) hit sets vs independent brute-force scan.
Context bytes = reference cards (path:line) that would be sent.
Memory = VmHWM peak RSS of each separate child process.
No model, no network, no accounts/publishing/money. Ansy files untouched.
Scale run replicates the same real files x10 (declared replication, vocab
does not grow) only to measure memory slope.
"""
import os, re, sys, json, time, hashlib, unicodedata, subprocess, statistics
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
        dn[:] = sorted(d for d in dn if d not in ("target", "input-project", "__pycache__")
                       and not (dp == ROOT and d[:2].isdigit() and int(d[:2]) >= 21))
        for f in sorted(fn):
            if os.path.splitext(f)[1] in EXTS:
                files.append(os.path.relpath(os.path.join(dp, f), ROOT))
    return files

def vmhwm_kb():
    for line in open("/proc/self/status"):
        if line.startswith("VmHWM:"):
            return int(line.split()[1])
    return 0

# ---------------- python child: build in-memory index + query ----------------
def python_child(repeat, keep_lines):
    files = [l.rstrip("\n") for l in open(os.path.join(OUT, "files.txt"), encoding="utf-8") if l.strip()]
    queries = [l.rstrip("\n") for l in open(os.path.join(OUT, "queries.txt"), encoding="utf-8")]
    t0 = time.perf_counter()
    index = defaultdict(list)
    lines_cache = {}
    for r in range(repeat):
        for i, rel in enumerate(files):
            fid = r * len(files) + i
            with open(os.path.join(ROOT, rel), encoding="utf-8", errors="ignore") as fh:
                lines = fh.read().splitlines()
            if keep_lines:
                lines_cache[fid] = lines
            for ln, line in enumerate(lines, 1):
                for t in set(tokens(line)):
                    index[t].append((fid, ln))
    build_s = time.perf_counter() - t0
    t0 = time.perf_counter()
    out, hits_total, ctx = [], 0, 0
    for qi, q in enumerate(queries):
        qt = tokens(q)
        if not qt:
            continue
        sets = [set(index.get(t, [])) for t in qt]
        hits = sorted(set.intersection(*sets)) if sets else []
        for fid, ln in hits:
            out.append(f"{qi}\t{fid}\t{ln}\n")
            ctx += len(f"{files[fid % len(files)]}:{ln}".encode()) + 1
        hits_total += len(hits)
    query_s = time.perf_counter() - t0
    tag = f"py{repeat}{'-lines' if keep_lines else ''}"
    with open(os.path.join(OUT, f"hits-{tag}.txt"), "w") as fh:
        fh.writelines(out)
    print(json.dumps({
        "build_ms": build_s * 1000, "query_ms": query_s * 1000,
        "total_ms": (build_s + query_s) * 1000, "vmhwm_kb": vmhwm_kb(),
        "terms": len(index), "postings": sum(len(v) for v in index.values()),
        "hits": hits_total, "context_bytes": ctx}))

# ---------------- orchestrator ----------------
def run(cmd):
    t0 = time.perf_counter()
    p = subprocess.run(cmd, capture_output=True, text=True)
    wall = (time.perf_counter() - t0) * 1000
    if p.returncode != 0:
        raise SystemExit(f"FAILED {cmd}\n{p.stdout}\n{p.stderr}")
    return wall, p.stdout

def kv(text):
    d = {}
    for tok in text.replace("\n", " ").split():
        if "=" in tok:
            k, v = tok.split("=", 1)
            try:
                d[k] = float(v) if "." in v else int(v)
            except ValueError:
                d[k] = v
    return d

def med(vals):
    return {"median": round(statistics.median(vals), 3),
            "min": round(min(vals), 3), "max": round(max(vals), 3), "runs": [round(v, 3) for v in vals]}

def read_hits(name):
    hits = defaultdict(set)
    for line in open(os.path.join(OUT, name)):
        qi, fid, ln = line.split()
        hits[int(qi)].add((int(fid), int(ln)))
    return hits

def main():
    files = load_corpus()
    corpus_bytes = sum(os.path.getsize(os.path.join(ROOT, f)) for f in files)
    with open(os.path.join(OUT, "files.txt"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(files) + "\n")

    hand = ["HOLD", "sha256", "Rust", "Swarm", "Laya", "Goldfish", "model_usage",
            "WhatsApp", "Telegram", "CI", "ألف ضعف", "سياق", "ذاكرة", "امتناع",
            "كاش", "بوابة", "هيكلة", "تكلفة", "سرعة", "موارد", "نجاح", "قياس",
            "تقرير", "مهام حقيقية", "سياقات طويلة", "استرجاع", "بطاقة",
            "امتناع زائد", "ذاكرة أثقل", "فوز عام", "Instinct", "Mute"]
    freq = Counter()
    for rel in files:
        seen = set()
        with open(os.path.join(ROOT, rel), encoding="utf-8", errors="ignore") as fh:
            for line in fh:
                seen.update(set(tokens(line)))
        freq.update(seen)
    rare = sorted(t for t, c in freq.items() if 1 <= c <= 5 and len(t) >= 6)
    sampled = rare[::max(1, len(rare) // 24)][:24]
    queries = hand + sampled + ["zzqxwnonexistent", "مصطلحغيرموجودابدا"]
    with open(os.path.join(OUT, "queries.txt"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(queries) + "\n")

    # ground truth: independent brute-force line scan
    truth = {}
    for qi, q in enumerate(queries):
        qt = tokens(q)
        hits = set()
        for fid, rel in enumerate(files):
            with open(os.path.join(ROOT, rel), encoding="utf-8", errors="ignore") as fh:
                for ln, line in enumerate(fh, 1):
                    lt = set(tokens(line))
                    if all(t in lt for t in qt):
                        hits.add((fid, ln))
        truth[qi] = hits

    # compile rust (std-only, offline)
    rustc = os.path.expanduser("~/.cargo/bin/rustc")
    run([rustc, "--edition=2021", "-O", "-C", "strip=symbols", "-o", os.path.join(OUT, "mute-index"),
         os.path.join(OUT, "src", "main.rs")])
    _, test_out = run([rustc, "--test", "--edition=2021", "-O", "-o", os.path.join(OUT, "mute-index-test"),
                       os.path.join(OUT, "src", "main.rs")])
    _, test_run = run([os.path.join(OUT, "mute-index-test")])

    def measure(repeat, reps):
        py, py_lines, rb, rq = [], [], [], []
        for _ in range(reps):
            wall, out = run([sys.executable, os.path.abspath(__file__), "--python-child", str(repeat)])
            d = json.loads(out.strip().splitlines()[-1]); d["wall_ms"] = wall; py.append(d)
            wall, out = run([os.path.join(OUT, "mute-index"), "build", ROOT,
                             os.path.join(OUT, "files.txt"),
                             os.path.join(OUT, f"index{repeat}.bin"), str(repeat)])
            d = kv(out); d["wall_ms"] = wall; rb.append(d)
            wall, out = run([os.path.join(OUT, "mute-index"), "query",
                             os.path.join(OUT, f"index{repeat}.bin"),
                             os.path.join(OUT, "queries.txt"),
                             os.path.join(OUT, f"hits-rust{repeat}.txt")])
            d = kv(out); d["wall_ms"] = wall; rq.append(d)
        # python with lines retained (the 21-report variant), once per scale
        wall, out = run([sys.executable, os.path.abspath(__file__), "--python-child", str(repeat), "--keep-lines"])
        d = json.loads(out.strip().splitlines()[-1]); d["wall_ms"] = wall; py_lines.append(d)
        return py, py_lines, rb, rq

    def exact_count(hits, repeat):
        n = len(files)
        ok = 0
        for qi in range(len(queries)):
            expected = {(r * n + fid, ln) for r in range(repeat) for (fid, ln) in truth[qi]}
            if hits.get(qi, set()) == expected:
                ok += 1
        return ok

    results = {"corpus_files": len(files), "corpus_bytes": corpus_bytes,
               "queries": len(queries), "truth_hits": sum(len(v) for v in truth.values()),
               "rust_tests": test_run.strip().splitlines()[-1] if test_run.strip() else "",
               "rust_binary_bytes": os.path.getsize(os.path.join(OUT, "mute-index")),
               "scales": {}}
    for repeat, reps in [(1, 5), (10, 3)]:
        py, py_lines, rb, rq = measure(repeat, reps)
        py_hits = read_hits(f"hits-py{repeat}.txt")
        rs_hits = read_hits(f"hits-rust{repeat}.txt")
        results["scales"][f"x{repeat}"] = {
            "repeat": repeat, "reps": reps,
            "python_exact_queries": exact_count(py_hits, repeat),
            "rust_exact_queries": exact_count(rs_hits, repeat),
            "python": {k: med([d[k] for d in py]) for k in
                       ["build_ms", "query_ms", "total_ms", "wall_ms", "vmhwm_kb"]},
            "python_terms": py[0]["terms"], "python_postings": py[0]["postings"],
            "python_hits": py[0]["hits"], "python_context_bytes": py[0]["context_bytes"],
            "python_keep_lines_vmhwm_kb": py_lines[0]["vmhwm_kb"],
            "rust_build": {k: med([d[k] for d in rb]) for k in ["build_ms", "wall_ms", "vmhwm_kb"]},
            "rust_query": {k: med([d[k] for d in rq]) for k in
                           ["open_ms", "query_ms", "total_ms", "wall_ms", "vmhwm_kb"]},
            "rust_terms": rb[0]["terms"], "rust_postings": rb[0]["postings"],
            "rust_index_bytes": rb[0]["index_bytes"], "rust_dict_bytes": rb[0]["dict_bytes"],
            "rust_postings_bytes": rb[0]["postings_bytes"], "rust_files_bytes": rb[0]["files_bytes"],
            "rust_hits": rq[0]["hits"], "rust_context_bytes": rq[0]["context_bytes"],
            "rust_bytes_read": rq[0]["bytes_read"],
        }
    with open(os.path.join(OUT, "results.json"), "w", encoding="utf-8") as fh:
        json.dump(results, fh, ensure_ascii=False, indent=1)
    print(json.dumps(results, ensure_ascii=False, indent=1))

if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--python-child":
        python_child(int(sys.argv[2]), "--keep-lines" in sys.argv)
    else:
        main()
