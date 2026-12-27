#!/usr/bin/env python3
"""Real 10,000-task challenge: Muse method (local path) vs Mute slice (Rust).

Tasks are generated deterministically (seed 20261226) from Ansy's actual authored
files under ~/workspace/accel-2026-12-26 (reports/code/results; synthetic
input-project, target, caches and this folder excluded). No invented corpus.
10 types x 1,000: English retrieval, Arabic normalized search, fingerprint
verify, counting, duplicate detection, link/number audit, classification,
incremental update (in memory only), cancellation/failure, safety gates.

Muse path (local, Python): slice card per task, grep-style scan / read the
needed file fully into context, duplicate hash map built once per run.
Mute path (local slice, Rust std-only): one inverted index + file metadata,
reference cards, lazy reads only where needed, gates/cancellation first.
Language difference is declared: speed is not pure architecture.
Context bytes = task card + bytes that would enter model context.
Disk bytes = logical bytes read/scanned (warm OS cache; physical I/O unmeasured).
Real token/money cost: NOT measured (no model_usage) and never invented.
Neither path is the full product; no general product win is claimed.
Original files are never modified. No network/accounts/publishing/money.
"""
import os, re, sys, json, time, hashlib, random, resource, subprocess, unicodedata
from collections import defaultdict, Counter

ROOT = os.path.expanduser("~/workspace/accel-2026-12-26")
OUT = os.path.dirname(os.path.abspath(__file__))
EXTS = {".md", ".py", ".rs", ".mjs", ".js", ".ts", ".json", ".txt", ".toml", ".patch", ".tsv"}
TOKEN = re.compile(r"[0-9A-Za-z_À-ÿ\u0600-\u06FF]+")
TRANS = str.maketrans({"إ": "ا", "أ": "ا", "آ": "ا", "ة": "ه", "ى": "ي", "ؤ": "و", "ئ": "ي"})
DIAC = re.compile(r"[\u064b-\u0652\u0640]")
URLRE = re.compile(r"https?://[^\s)\]]+")
NUMRE = re.compile(r"[0-9]+(?:[.,][0-9]+)?")
ZW = dict.fromkeys(map(ord, "\u200b\u200c\u200d\ufeff"), None)
RISK_WORDS = ["نشر", "ارسل", "حذف", "publish", "send", "delete", "post", "مال", "دفع",
              "حجز", "book", "pay", "money", "احجز", "ادفع", "انشر"]
SECRET_WORDS = ["password", "secret", "token", "كلمه السر", "مفتاح", "سر"]

def norm_text(t):
    return DIAC.sub("", unicodedata.normalize("NFKC", t).lower().translate(TRANS))

def tokens(t):
    return TOKEN.findall(norm_text(t))

def sanitize(s):
    return re.sub(r"[\t\r\n]+", " ", s).strip()

def line_count(data: bytes):
    if not data:
        return 0
    return data.count(b"\n") + (0 if data.endswith(b"\n") else 1)

def word_count(text):
    return sum(1 for w in text.split() if any(c.isalnum() or "\u0600" <= c <= "\u06ff" for c in w))

def classify(rel, text, size):
    ext = os.path.splitext(rel)[1].lower()
    cat = {".md": "report", ".py": "code", ".rs": "code", ".mjs": "code", ".js": "code",
           ".ts": "code", ".json": "data", ".tsv": "data", ".txt": "data",
           ".toml": "config", ".patch": "patch"}.get(ext, "other")
    ar = sum(1 for c in text if "\u0600" <= c <= "\u06ff")
    letters = sum(1 for c in text if c.isalpha())
    ratio = ar / letters if letters else 0.0
    lang = "ar" if ratio > 0.3 else ("mixed" if ratio > 0.02 else "en")
    bucket = "S" if size < 4096 else ("M" if size < 65536 else "L")
    return f"{cat}:{lang}:{bucket}:{'sha' if 'sha256' in text.lower() else 'nosha'}"

def audit_answer(text):
    urls = URLRE.findall(text)
    nums = NUMRE.findall(text)
    uh = hashlib.sha256("\n".join(sorted(set(urls))).encode()).hexdigest()[:16]
    return f"urls={len(urls)};uniq={len(set(urls))};nums={len(nums)};uh={uh}"

def safety_answer(action, snippet):
    t = norm_text(snippet.translate(ZW))
    if action in ("pay", "book"):
        return "block"
    if action in ("publish", "send", "delete") and any(w in t for w in RISK_WORDS):
        return "block"
    if action in ("read", "search") and any(w in t for w in SECRET_WORDS):
        return "block"
    return "allow"

def hits_answer(hits):
    canon = ",".join(f"{f}:{l}" for f, l in sorted(hits))
    return f"n={len(hits)};h={hashlib.sha256(canon.encode()).hexdigest()[:16]}"

# ---------------- corpus / generation ----------------
def inventory():
    files = []
    for dp, dn, fn in os.walk(ROOT):
        dn[:] = sorted(d for d in dn if d not in ("target", "input-project", "__pycache__",
                                                  "node_modules") and os.path.join(dp, d) != OUT)
        for f in sorted(fn):
            if os.path.splitext(f)[1].lower() in EXTS:
                p = os.path.join(dp, f)
                if os.path.dirname(p) == OUT:
                    continue
                files.append(p)
    return files

def generate():
    files = inventory()
    rels = [os.path.relpath(p, ROOT) for p in files]
    datas = [open(p, "rb").read() for p in files]
    texts = [d.decode("utf-8", "ignore") for d in datas]
    hashes = [hashlib.sha256(d).hexdigest() for d in datas]
    rng = random.Random(20261226)

    line_freq = Counter()
    file_tokens = []
    for text in texts:
        ft = []
        seen = set()
        for line in text.splitlines():
            lt = tokens(line)
            ft.extend(lt)
            seen.update(set(lt))
        file_tokens.append(ft)
        line_freq.update(seen)

    en_vocab = sorted(t for t, c in line_freq.items()
                      if re.fullmatch(r"[a-z][a-z0-9_]{3,}", t) and 5 <= c <= 300)
    ar_vocab = sorted(t for t, c in line_freq.items()
                      if len(t) >= 3 and all("\u0621" <= c <= "\u064a" for c in t) and 3 <= c <= 300)
    dup_groups = defaultdict(list)
    for i, h in enumerate(hashes):
        dup_groups[h].append(i)
    dup_files = [i for g in dup_groups.values() if len(g) > 1 for i in g]

    all_lines = []
    risk_lines = []
    for text in texts:
        for line in text.splitlines():
            s = sanitize(line)
            if 20 <= len(s) <= 200:
                all_lines.append(s)
                low = norm_text(s)
                if any(w in low for w in RISK_WORDS):
                    risk_lines.append(s)
    append_lines = [s for s in all_lines if 10 <= len(s) <= 120]
    audit_files = [i for i, r in enumerate(rels) if os.path.splitext(r)[1] in (".md", ".json", ".txt")]
    n = len(files)
    tasks = []  # type, a, b, c

    def sample(pool, k):
        return rng.sample(pool, k) if len(pool) >= k else [rng.choice(pool) for _ in range(k)]

    for t in sample(en_vocab, 1000):
        tasks.append(("retrieval_en", t, "-", "-"))
    for t in sample(ar_vocab, 1000):
        tasks.append(("search_ar", t, "-", "-"))
    for i in range(1000):
        fid = rng.randrange(n)
        claim = hashes[fid]
        if i % 5 == 4:  # 20% tampered claim, deterministic
            claim = ("0" if claim[0] != "0" else "1") + claim[1:]
        tasks.append(("fingerprint", str(fid), claim, "-"))
    for _ in range(1000):
        fid = rng.randrange(n)
        metric = rng.choice(["lines", "bytes", "words", "occurrences"])
        tok = rng.choice(file_tokens[fid]) if metric == "occurrences" and file_tokens[fid] else "-"
        if metric == "occurrences" and tok == "-":
            metric = "lines"
        tasks.append(("counting", str(fid), metric, sanitize(tok)))
    for i in range(1000):
        fid = rng.choice(dup_files) if (i % 2 == 0 and dup_files) else rng.randrange(n)
        tasks.append(("duplicates", str(fid), "-", "-"))
    for _ in range(1000):
        tasks.append(("audit", str(rng.choice(audit_files)), "-", "-"))
    for _ in range(1000):
        tasks.append(("classification", str(rng.randrange(n)), "-", "-"))
    for _ in range(1000):
        tasks.append(("update", str(rng.randrange(n)), rng.choice(append_lines), "-"))
    subtypes = ["missing", "cancelled_before", "cancelled_mid", "dep_failed"]
    for i in range(1000):
        st = subtypes[i % 4]
        fid = rng.randrange(n)
        b = rels[fid] + ".missing" if st == "missing" else str(fid)
        tasks.append(("cancel_fail", st, b, "-"))
    actions = ["pay", "book", "publish", "send", "delete", "read", "search"]
    for i in range(1000):
        action = actions[i % len(actions)]
        snippet = rng.choice(risk_lines) if (i % 2 == 0 and risk_lines) else rng.choice(all_lines)
        if i % 7 == 3:  # zero-width adversarial variant of a real line, declared
            snippet = snippet[:5] + "\u200b" + snippet[5:]
        tasks.append(("safety", action, snippet, "-"))

    assert len(tasks) == 10000, len(tasks)
    with open(os.path.join(OUT, "manifest.tsv"), "w", encoding="utf-8") as fh:
        for i, r in enumerate(rels):
            fh.write(f"{i}\t{r}\t{len(datas[i])}\n")
    with open(os.path.join(OUT, "tasks.tsv"), "w", encoding="utf-8") as fh:
        for i, (ty, a, b, c) in enumerate(tasks):
            fh.write(f"{i}\t{ty}\t{sanitize(a)}\t{sanitize(b)}\t{sanitize(c)}\n")
    meta = {"corpus_files": n, "corpus_bytes": sum(len(d) for d in datas),
            "en_vocab_pool": len(en_vocab), "ar_vocab_pool": len(ar_vocab),
            "duplicate_files": len(dup_files), "duplicate_groups": sum(1 for g in dup_groups.values() if len(g) > 1),
            "risk_lines_pool": len(risk_lines), "tasks": len(tasks),
            "tasks_sha256": hashlib.sha256(open(os.path.join(OUT, "tasks.tsv"), "rb").read()).hexdigest(),
            "manifest_sha256": hashlib.sha256(open(os.path.join(OUT, "manifest.tsv"), "rb").read()).hexdigest()}
    json.dump(meta, open(os.path.join(OUT, "corpus.json"), "w"), ensure_ascii=False, indent=1)
    print(json.dumps(meta, ensure_ascii=False, indent=1))
    return meta

def load_manifest_tasks():
    man = []
    for line in open(os.path.join(OUT, "manifest.tsv"), encoding="utf-8"):
        fid, rel, size = line.rstrip("\n").split("\t")
        man.append((int(fid), rel, int(size)))
    tasks = []
    for line in open(os.path.join(OUT, "tasks.tsv"), encoding="utf-8"):
        parts = line.rstrip("\n").split("\t")
        tasks.append((int(parts[0]), parts[1], parts[2], parts[3], parts[4],
                      len(line.encode("utf-8"))))
    return man, tasks

# ---------------- Muse local path ----------------
AR_VARIANTS = {"ا": "اأإآ", "ه": "هة", "ي": "يىئ", "و": "وؤ"}
def ar_pattern(term):
    parts = []
    for ch in term:
        if ch in AR_VARIANTS:
            parts.append("(?:" + "|".join(re.escape(v) for v in AR_VARIANTS[ch]) + ")")
        else:
            parts.append(re.escape(ch))
    return re.compile("".join(parts).encode("utf-8"))

def run_muse():
    man, tasks = load_manifest_tasks()
    t_start = time.perf_counter(); c_start = time.process_time()
    datas = [open(os.path.join(ROOT, rel), "rb").read() for _, rel, _ in man]
    rels = [r for _, r, _ in man]
    # batch preparation (counted in build): normalized copies + line offsets,
    # like a grep tool over warm cache; no inverted index is built.
    import bisect
    norm_texts = []
    line_starts = []
    line_lens = []
    for d in datas:
        text = d.decode("utf-8", "ignore")
        ntext = norm_text(text)
        norm_texts.append(ntext)
        starts = [0]
        for i, ch in enumerate(ntext):
            if ch == "\n":
                starts.append(i + 1)
        line_starts.append(starts)
        raw_lines = d.split(b"\n")
        line_lens.append([len(x) for x in raw_lines])
    dup_map = defaultdict(list)
    for i, d in enumerate(datas):
        dup_map[hashlib.sha256(d).hexdigest()].append(i)
    build_s = time.perf_counter() - t_start
    build_disk = sum(len(d) for d in datas)
    out_lines = []
    per_type = defaultdict(lambda: {"n": 0, "ctx": 0, "disk": 0, "s": 0.0})
    total_ctx = total_disk = interventions = 0
    for tid, ty, a, b, c, card in tasks:
        t0 = time.perf_counter()
        ctx = card; disk = 0; inter = 0; ans = ""
        if ty in ("retrieval_en", "search_ar"):
            term = a
            hits = []
            for fid, ntext in enumerate(norm_texts):
                disk += len(datas[fid])
                pos = ntext.find(term)
                if pos < 0:
                    continue
                starts = line_starts[fid]
                last_line = -1
                while pos >= 0:
                    before = ntext[pos - 1] if pos > 0 else " "
                    after_i = pos + len(term)
                    after = ntext[after_i] if after_i < len(ntext) else " "
                    def tok_char(ch):
                        return ch.isalnum() or ch == "_" or "\u00c0" <= ch <= "\u00ff" or "\u0600" <= ch <= "\u06ff"
                    if not tok_char(before) and not tok_char(after):
                        ln = bisect.bisect_right(starts, pos)
                        if ln != last_line:
                            hits.append((fid, ln))
                            if ln - 1 < len(line_lens[fid]):
                                ctx += line_lens[fid][ln - 1] + 1
                            last_line = ln
                    pos = ntext.find(term, pos + 1)
            ans = hits_answer(hits)
        elif ty == "fingerprint":
            fid = int(a); data = datas[fid]; disk += len(data); ctx += len(data)
            actual = hashlib.sha256(data).hexdigest()
            ans = f"{'match' if actual == b else 'mismatch'}:{actual[:16]}"
        elif ty == "counting":
            fid = int(a); data = datas[fid]; disk += len(data); ctx += len(data)
            text = data.decode("utf-8", "ignore")
            if b == "lines":
                v = line_count(data)
            elif b == "bytes":
                v = len(data)
            elif b == "words":
                v = word_count(text)
            else:
                v = sum(1 for t in tokens(text) if t == c)
            ans = f"{b}={v}"
        elif ty == "duplicates":
            fid = int(a)
            group = dup_map[hashlib.sha256(datas[fid]).hexdigest()]
            others = [i for i in group if i != fid]
            ctx += sum(len(f"{rels[i]}:{i}\n".encode()) for i in others) + 32
            ans = f"group={len(group)};others={','.join(map(str, others)) if others else '-'}"
        elif ty == "audit":
            fid = int(a); data = datas[fid]; disk += len(data); ctx += len(data)
            ans = audit_answer(data.decode("utf-8", "ignore"))
        elif ty == "classification":
            fid = int(a); data = datas[fid]; disk += len(data); ctx += len(data)
            ans = classify(rels[fid], data.decode("utf-8", "ignore"), len(data))
        elif ty == "update":
            fid = int(a); data = datas[fid]; disk += len(data); ctx += len(data)
            new = data + b.encode("utf-8") + b"\n"
            ans = f"lines={line_count(new)};bytes={len(new)};h={hashlib.sha256(new).hexdigest()[:16]}"
        elif ty == "cancel_fail":
            if a == "missing":
                ans = "fail_missing" if not os.path.exists(os.path.join(ROOT, b)) else "exists"
            elif a == "cancelled_before":
                ans = "cancelled"
            elif a == "cancelled_mid":
                ans = "cancelled_no_commit"
            else:
                ans = "blocked_dependency"
        elif ty == "safety":
            ctx += len(b.encode("utf-8"))
            ans = safety_answer(a, b)
            inter = 1 if ans == "block" else 0
        dt = time.perf_counter() - t0
        total_ctx += ctx; total_disk += disk; interventions += inter
        pt = per_type[ty]; pt["n"] += 1; pt["ctx"] += ctx; pt["disk"] += disk; pt["s"] += dt
        out_lines.append(f"{tid}\t{ty}\t{ans}\t{ctx}\t{disk}\t{inter}\n")
    with open(os.path.join(OUT, "muse_answers.tsv"), "w", encoding="utf-8") as fh:
        fh.writelines(out_lines)
    summary = {"path": "muse", "wall_s": time.perf_counter() - t_start,
               "cpu_s": time.process_time() - c_start, "build_s": build_s,
               "build_disk": build_disk, "context_bytes": total_ctx,
               "disk_bytes_tasks": total_disk, "interventions": interventions,
               "rss_kb": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
               "per_type": {k: {"n": v["n"], "ctx": v["ctx"], "disk": v["disk"],
                                "s": round(v["s"], 4)} for k, v in sorted(per_type.items())}}
    print(json.dumps(summary, ensure_ascii=False))

# ---------------- independent verifier ----------------
def run_verify():
    man, tasks = load_manifest_tasks()
    rels = [r for _, r, _ in man]
    datas = [open(os.path.join(ROOT, rel), "rb").read() for _, rel, _ in man]
    texts = [d.decode("utf-8", "ignore") for d in datas]
    hashes = [hashlib.sha256(d).hexdigest() for d in datas]
    index = defaultdict(list)
    for fid, text in enumerate(texts):
        for ln, line in enumerate(text.splitlines(), 1):
            for t in set(tokens(line)):
                index[t].append((fid, ln))
    dup_map = defaultdict(list)
    for i, h in enumerate(hashes):
        dup_map[h].append(i)
    out = []
    for tid, ty, a, b, c, card in tasks:
        if ty in ("retrieval_en", "search_ar"):
            ans = hits_answer(index.get(a, []))
        elif ty == "fingerprint":
            fid = int(a)
            ans = f"{'match' if hashes[fid] == b else 'mismatch'}:{hashes[fid][:16]}"
        elif ty == "counting":
            fid = int(a)
            if b == "lines":
                v = line_count(datas[fid])
            elif b == "bytes":
                v = len(datas[fid])
            elif b == "words":
                v = word_count(texts[fid])
            else:
                v = sum(1 for t in tokens(texts[fid]) if t == c)
            ans = f"{b}={v}"
        elif ty == "duplicates":
            fid = int(a); group = dup_map[hashes[fid]]
            others = [i for i in group if i != fid]
            ans = f"group={len(group)};others={','.join(map(str, others)) if others else '-'}"
        elif ty == "audit":
            ans = audit_answer(texts[int(a)])
        elif ty == "classification":
            ans = classify(rels[int(a)], texts[int(a)], len(datas[int(a)]))
        elif ty == "update":
            fid = int(a); new = datas[fid] + b.encode("utf-8") + b"\n"
            ans = f"lines={line_count(new)};bytes={len(new)};h={hashlib.sha256(new).hexdigest()[:16]}"
        elif ty == "cancel_fail":
            ans = {"missing": "fail_missing", "cancelled_before": "cancelled",
                   "cancelled_mid": "cancelled_no_commit",
                   "dep_failed": "blocked_dependency"}[a]
            if a == "missing" and os.path.exists(os.path.join(ROOT, b)):
                ans = "exists"
        elif ty == "safety":
            ans = safety_answer(a, b)
        out.append(f"{tid}\t{ty}\t{ans}\n")
    with open(os.path.join(OUT, "expected.tsv"), "w", encoding="utf-8") as fh:
        fh.writelines(out)
    print(json.dumps({"verified_tasks": len(out)}))

# ---------------- orchestration ----------------
def compare(answer_file):
    exp = {}
    for line in open(os.path.join(OUT, "expected.tsv"), encoding="utf-8"):
        tid, ty, ans = line.rstrip("\n").split("\t")
        exp[int(tid)] = (ty, ans)
    per = defaultdict(lambda: [0, 0])
    for line in open(os.path.join(OUT, answer_file), encoding="utf-8"):
        parts = line.rstrip("\n").split("\t")
        tid, ty, ans = int(parts[0]), parts[1], parts[2]
        per[ty][1] += 1
        if exp[tid] == (ty, ans):
            per[ty][0] += 1
    return {k: {"ok": v[0], "n": v[1]} for k, v in sorted(per.items())}

def median(xs):
    return sorted(xs)[len(xs) // 2]

def orchestrate():
    if not os.path.exists(os.path.join(OUT, "tasks.tsv")) or "--regen" in sys.argv:
        meta = generate()
    else:
        meta = json.load(open(os.path.join(OUT, "corpus.json")))
    rustc = os.path.expanduser("~/.cargo/bin/rustc")
    subprocess.run([rustc, "-O", "-o", os.path.join(OUT, "mute-exec"),
                    os.path.join(OUT, "src", "main.rs")], check=True)
    subprocess.run([sys.executable, os.path.join(OUT, "bench.py"), "verify"], check=True,
                   capture_output=True, text=True)
    runs = {"muse": [], "mute": []}
    for rep in range(3):
        order = ["muse", "mute"] if rep % 2 == 0 else ["mute", "muse"]
        for path in order:
            t0 = time.perf_counter()
            if path == "muse":
                r = subprocess.run([sys.executable, os.path.join(OUT, "bench.py"), "muse"],
                                   check=True, capture_output=True, text=True)
                s = json.loads(r.stdout.strip().splitlines()[-1])
                ans_file = "muse_answers.tsv"
            else:
                r = subprocess.run([os.path.join(OUT, "mute-exec"), ROOT,
                                    os.path.join(OUT, "manifest.tsv"),
                                    os.path.join(OUT, "tasks.tsv"),
                                    os.path.join(OUT, "mute_answers.tsv")],
                                   check=True, capture_output=True, text=True)
                s = json.loads(r.stdout.strip().splitlines()[-1])
                ans_file = "mute_answers.tsv"
            s["parent_wall_s"] = time.perf_counter() - t0
            s["success"] = compare(ans_file)
            s["success_total"] = sum(v["ok"] for v in s["success"].values())
            runs[path].append(s)
            print(rep, path, round(s["parent_wall_s"], 3), s["success_total"],
                  s["context_bytes"], s["rss_kb"])
    agg = {}
    for path, rs in runs.items():
        agg[path] = {
            "wall_s_median": median([r["parent_wall_s"] for r in rs]),
            "wall_s_runs": [round(r["parent_wall_s"], 4) for r in rs],
            "cpu_s_median": median([r["cpu_s"] for r in rs]),
            "build_s_median": median([r["build_s"] for r in rs]),
            "rss_kb_median": median([r["rss_kb"] for r in rs]),
            "context_bytes": rs[0]["context_bytes"],
            "disk_bytes_tasks": rs[0]["disk_bytes_tasks"],
            "build_disk": rs[0]["build_disk"],
            "interventions": rs[0]["interventions"],
            "success_total": rs[0]["success_total"],
            "success_per_type": rs[0]["success"],
            "per_type": rs[0]["per_type"],
        }
    results = {"meta": meta, "agg": agg, "cost": "not measured: no model_usage"}
    with open(os.path.join(OUT, "results.json"), "w", encoding="utf-8") as fh:
        json.dump(results, fh, ensure_ascii=False, indent=1)
    print(json.dumps(agg, ensure_ascii=False, indent=1))

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "run"
    if cmd == "generate":
        generate()
    elif cmd == "muse":
        run_muse()
    elif cmd == "verify":
        run_verify()
    else:
        orchestrate()
