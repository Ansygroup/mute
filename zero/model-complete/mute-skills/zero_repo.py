#!/usr/bin/env python3
"""Zero repo-map + compressed-context skills (original, local only).

Idea class: repository diagram / whole-repo-one-page tools. No code,
prompts, assets or formats copied from any such tool; this is a small
stdlib-only implementation written for Mute/Zero/Mute Phone.

1. repo-map   -- walk a LOCAL directory, never execute anything,
                 never touch the network, skip binaries and secret
                 files, extract languages / entrypoints / symbols /
                 local import edges, report hubs and orphans.
2. context-pack -- given a local directory + a question + a character
                 budget, rank files by evidence (path, symbols,
                 content terms), then emit ONE compact markdown pack:
                 map header, per-file signatures and the most relevant
                 line windows, secret-redacted, inside the budget.
                 Reports original bytes vs pack bytes.

Honest limits: import resolution is heuristic (relative paths and
common module layouts), symbol extraction is regex-based, ranking is
term evidence not embeddings, and token counts are a chars/4 estimate.
"""
import argparse, json, math, os, re, sys, time
from collections import Counter, defaultdict

SKIP_DIRS = {".git", "node_modules", "target", "__pycache__", ".venv",
             "venv", "dist", "build", ".next", ".cache", "vendor",
             ".idea", ".vscode", "Pods", "DerivedData"}
SECRET_NAMES = {".env", ".netrc", "credentials", "id_rsa", "id_ed25519"}
SECRET_RE = re.compile(r"(^\.env($|\.)|secret|credential|\.pem$|\.key$|"
                       r"id_rsa|id_ed25519|\.p12$|\.keystore$)", re.I)
LANG = {".py": "python", ".rs": "rust", ".js": "javascript",
        ".mjs": "javascript", ".ts": "typescript", ".tsx": "tsx",
        ".jsx": "jsx", ".go": "go", ".java": "java", ".kt": "kotlin",
        ".swift": "swift", ".c": "c", ".h": "c-header", ".cpp": "cpp",
        ".hpp": "cpp-header", ".cs": "csharp", ".rb": "ruby",
        ".php": "php", ".sh": "shell", ".md": "markdown",
        ".json": "json", ".toml": "toml", ".yaml": "yaml",
        ".yml": "yaml", ".html": "html", ".css": "css", ".sql": "sql"}
CODE_LANGS = {"python", "rust", "javascript", "typescript", "tsx",
              "jsx", "go", "java", "kotlin", "swift", "c", "cpp",
              "csharp", "ruby", "php", "shell"}
MAX_FILE = 400_000
REDACT = [
    (re.compile(r"(?i)(api[_-]?key|secret|token|password|passwd|auth)"
                r"(\s*[:=]\s*)[\"']?[^\s\"',}]{6,}"), r"\1\2<redacted>"),
    (re.compile(r"\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|"
                r"AKIA[A-Z0-9]{16}|xox[bap]-[A-Za-z0-9-]{10,})\b"),
     "<redacted>"),
    (re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"),
     "<email>"),
]

def redact(text):
    for pat, rep in REDACT:
        text = pat.sub(rep, text)
    return text

def is_secret_name(name):
    return name in SECRET_NAMES or bool(SECRET_RE.search(name))

def scan(root, max_files=4000):
    root = os.path.realpath(root)
    if not os.path.isdir(root):
        raise ValueError("path must be an existing local directory")
    files, skipped = [], Counter()
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS
                             and not d.startswith(".git"))
        for name in sorted(filenames):
            if len(files) >= max_files:
                skipped["over_file_cap"] += 1
                continue
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, root)
            if is_secret_name(name):
                skipped["secret_name"] += 1
                continue
            if os.path.islink(full) and not os.path.realpath(full).startswith(root):
                skipped["symlink_outside"] += 1
                continue
            ext = os.path.splitext(name)[1].lower()
            lang = LANG.get(ext)
            if not lang:
                skipped["unknown_or_binary"] += 1
                continue
            try:
                size = os.path.getsize(full)
            except OSError:
                skipped["unreadable"] += 1
                continue
            if size > MAX_FILE:
                skipped["too_large"] += 1
                continue
            try:
                with open(full, "rb") as fh:
                    raw = fh.read()
                if b"\x00" in raw[:4096]:
                    skipped["binary_content"] += 1
                    continue
                text = raw.decode("utf-8", "replace")
            except OSError:
                skipped["unreadable"] += 1
                continue
            files.append({"path": rel, "lang": lang, "bytes": size,
                          "lines": text.count("\n") + 1, "text": text})
    return root, files, skipped

SYMBOL_RES = [
    re.compile(r"^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)", re.M),
    re.compile(r"^\s*class\s+([A-Za-z_]\w*)", re.M),
    re.compile(r"^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)", re.M),
    re.compile(r"^\s*(?:pub\s+)?(?:struct|enum|trait|impl)\s+([A-Za-z_]\w*)", re.M),
    re.compile(r"^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)", re.M),
    re.compile(r"^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=", re.M),
    re.compile(r"^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)", re.M),
    re.compile(r"^\s*(?:public|private|protected)?\s*(?:static\s+)?"
               r"(?:class|interface|enum)\s+([A-Za-z_]\w*)", re.M),
]

def symbols(text, cap=24):
    out, seen = [], set()
    for pat in SYMBOL_RES:
        for m in pat.finditer(text):
            if m.group(1) not in seen:
                seen.add(m.group(1))
                out.append(m.group(1))
    return out[:cap]

IMPORT_RES = [
    re.compile(r"^\s*from\s+([.\w]+)\s+import", re.M),          # python
    re.compile(r"^\s*import\s+([.\w]+)", re.M),                 # py/go-ish
    re.compile(r"""(?:from|require\(|import\()\s*["']([^"']+)["']"""),
    re.compile(r"^\s*(?:pub\s+)?mod\s+([A-Za-z_]\w*)\s*;", re.M),  # rust
    re.compile(r"^\s*use\s+(?:crate|super|self)::([A-Za-z_]\w*)", re.M),
    re.compile(r"""#include\s*"([^"]+)\""""),
]

def raw_imports(text):
    out = []
    for pat in IMPORT_RES:
        out.extend(m.group(1) for m in pat.finditer(text))
    return out

def resolve(imp, src_rel, by_path, by_stem):
    """Heuristic local resolution; returns rel path or None."""
    src_dir = os.path.dirname(src_rel)
    cands = []
    if imp.startswith("."):
        base = os.path.normpath(os.path.join(src_dir, imp))
        cands += [base, base + ".py", base + ".js", base + ".ts",
                  base + ".tsx", base + ".rs",
                  os.path.join(base, "index.js"),
                  os.path.join(base, "index.ts"),
                  os.path.join(base, "__init__.py"),
                  os.path.join(base, "mod.rs")]
    dotted = imp.replace(".", "/")
    cands += [dotted + ".py", dotted + ".rs",
              os.path.join(dotted, "mod.rs"),
              os.path.join(dotted, "__init__.py"),
              os.path.join(src_dir, imp + ".rs"),
              os.path.join(src_dir, imp, "mod.rs"),
              os.path.join(src_dir, imp + ".py"),
              os.path.join(src_dir, imp + ".h"),
              os.path.join(src_dir, imp)]
    for c in cands:
        c = os.path.normpath(c)
        if c in by_path and c != src_rel:
            return c
    stem = os.path.basename(imp.rstrip("/")).split(".")[0]
    hits = [p for p in by_stem.get(stem, []) if p != src_rel]
    return hits[0] if len(hits) == 1 else None

ENTRY_HINTS = ("main.", "index.", "app.", "__main__", "lib.rs",
               "mod.rs", "server.", "cli.")

def build_map(root, max_files=4000):
    t0 = time.perf_counter()
    root, files, skipped = scan(root, max_files)
    by_path = {f["path"]: f for f in files}
    by_stem = defaultdict(list)
    for f in files:
        by_stem[os.path.splitext(os.path.basename(f["path"]))[0]].append(f["path"])
    edges, ext_imports = [], Counter()
    indeg, outdeg = Counter(), Counter()
    for f in files:
        f["symbols"] = symbols(f["text"]) if f["lang"] in CODE_LANGS else []
        seen = set()
        for imp in raw_imports(f["text"]):
            tgt = resolve(imp, f["path"], by_path, by_stem)
            if tgt and tgt not in seen:
                seen.add(tgt)
                edges.append({"from": f["path"], "to": tgt})
                outdeg[f["path"]] += 1
                indeg[tgt] += 1
            elif not tgt:
                ext_imports[imp.split("/")[0].split(".")[0]] += 1
    langs = Counter(f["lang"] for f in files)
    lang_bytes = Counter()
    for f in files:
        lang_bytes[f["lang"]] += f["bytes"]
    dirs = Counter(os.path.dirname(f["path"]) or "." for f in files)
    entry = [f["path"] for f in files
             if os.path.basename(f["path"]).startswith(ENTRY_HINTS)]
    hubs = sorted(((indeg[p] + outdeg[p], p, indeg[p], outdeg[p])
                   for p in by_path), reverse=True)[:12]
    orphans = [f["path"] for f in files if f["lang"] in CODE_LANGS
               and indeg[f["path"]] == 0 and outdeg[f["path"]] == 0
               and f["path"] not in entry]
    total_bytes = sum(f["bytes"] for f in files)
    result = {
        "ok": True, "skill": "repo-map", "local_only": True,
        "root_name": os.path.basename(root) or root,
        "files": len(files), "total_bytes": total_bytes,
        "total_lines": sum(f["lines"] for f in files),
        "languages": [{"lang": l, "files": langs[l],
                       "bytes": lang_bytes[l]} for l, _ in langs.most_common()],
        "top_dirs": [{"dir": d, "files": c} for d, c in dirs.most_common(12)],
        "entrypoints": entry[:20],
        "hubs": [{"path": p, "degree": d, "in": i, "out": o}
                 for d, p, i, o in hubs if d > 0],
        "orphan_code_files": orphans[:20], "orphan_count": len(orphans),
        "edges": edges[:400], "edge_count": len(edges),
        "external_import_roots": [{"name": n, "refs": c}
                                  for n, c in ext_imports.most_common(15)],
        "largest_files": [{"path": f["path"], "bytes": f["bytes"],
                           "lines": f["lines"]}
                          for f in sorted(files, key=lambda x: -x["bytes"])[:10]],
        "skipped": dict(skipped),
        "seconds": round(time.perf_counter() - t0, 4),
        "note": "heuristic regex symbols/imports; nothing executed, "
                "no network, secret-named and binary files never read",
    }
    return result, files

def terms(query):
    return [t for t in re.findall(r"[a-z0-9_\u0600-\u06ff]+",
                                  query.lower()) if len(t) >= 3]

def context_pack(root, query, budget=12000, max_files=4000):
    t0 = time.perf_counter()
    budget = max(1500, min(int(budget or 12000), 200_000))
    m, files = build_map(root, max_files)
    q = terms(query)
    scored = []
    for f in files:
        low_path = f["path"].lower()
        low_text = f["text"].lower()
        score = 0.0
        for t in q:
            if t in low_path:
                score += 6
            if any(t in s.lower() for s in f.get("symbols", [])):
                score += 5
            score += min(low_text.count(t), 12) * 0.7
        if f["lang"] in CODE_LANGS:
            score += 1.0
        if os.path.basename(f["path"]).startswith(ENTRY_HINTS):
            score += 1.5
        score += math.log1p(f["bytes"]) / 20.0
        scored.append((score, f))
    scored.sort(key=lambda x: -x[0])

    header = [f"# Context pack: {m['root_name']}",
              f"Question: {query}",
              f"Repo: {m['files']} files, {m['total_bytes']} bytes, "
              f"{m['total_lines']} lines; languages: " +
              ", ".join(f"{l['lang']} {l['files']}" for l in m["languages"][:6]),
              "Entrypoints: " + (", ".join(m["entrypoints"][:8]) or "none found"),
              "Hubs: " + (", ".join(h["path"] for h in m["hubs"][:8]) or "none"),
              ""]
    pack = "\n".join(header)
    included, omitted = [], 0
    for score, f in scored:
        if q and score < 2.0 and included:
            omitted += 1
            continue
        lines = f["text"].splitlines()
        windows = []
        if q:
            hit_lines = [i for i, ln in enumerate(lines)
                         if any(t in ln.lower() for t in q)]
            # merge nearby hits into windows, keep the densest few
            spans = []
            for i in hit_lines:
                a, b = max(0, i - 2), min(len(lines), i + 3)
                if spans and a <= spans[-1][1]:
                    spans[-1] = (spans[-1][0], max(spans[-1][1], b))
                else:
                    spans.append((a, b))
            # cap each window and total snippet lines per file so one
            # huge file cannot eat the whole budget
            capped = []
            for a, b in spans:
                if b - a > 24:
                    mid = (a + b) // 2
                    a, b = max(0, mid - 12), min(len(lines), mid + 12)
                capped.append((a, b))
            capped.sort(key=lambda s: -(s[1] - s[0]))
            windows, used = [], 0
            for a, b in capped[:4]:
                if used + (b - a) > 48:
                    b = a + max(0, 48 - used)
                if b > a:
                    windows.append((a, b))
                    used += b - a
            windows.sort()
        if not windows:
            windows = [(0, min(len(lines), 18))]
        body = []
        for a, b in windows:
            body.append(f"  L{a+1}-{b}:")
            body.extend("  " + redact(ln.rstrip())[:160]
                        for ln in lines[a:b])
        syms = ", ".join(f.get("symbols", [])[:14])
        block = (f"## {f['path']} ({f['lang']}, {f['bytes']}B, "
                 f"score {score:.1f})\n"
                 + (f"Symbols: {syms}\n" if syms else "")
                 + "\n".join(body) + "\n\n")
        if len(pack) + len(block) > budget:
            omitted += 1
            if len(included) >= 3:
                # keep scanning: a smaller later block may still fit
                continue
            block = block[:max(0, budget - len(pack) - 40)] + "\n[truncated]\n"
            if len(block) < 120:
                break
        pack += block
        included.append({"path": f["path"], "score": round(score, 2),
                         "bytes": f["bytes"]})
        if len(pack) >= budget:
            break
    pack = pack[:budget]
    return {
        "ok": True, "skill": "context-pack", "local_only": True,
        "query": query, "budget_chars": budget,
        "repo_files": m["files"], "repo_bytes": m["total_bytes"],
        "pack_chars": len(pack), "pack_bytes": len(pack.encode()),
        "est_tokens": len(pack) // 4,
        "compression_ratio": round(m["total_bytes"] /
                                   max(1, len(pack.encode())), 2),
        "included_files": included, "included_count": len(included),
        "omitted_files": m["files"] - len(included),
        "skipped": m["skipped"],
        "seconds": round(time.perf_counter() - t0, 4),
        "pack": pack,
        "note": "term-evidence ranking, regex symbols, chars/4 token "
                "estimate; secret-named/binary files excluded, "
                "secret-looking values redacted, nothing uploaded",
    }

def bench(root):
    t0 = time.perf_counter()
    m, _ = build_map(root)
    map_s = time.perf_counter() - t0
    queries = ["pcp token partner link", "skills routing expert",
               "voice speech arabic", "game terrain physics mesh"]
    packs = []
    for q in queries:
        p = context_pack(root, q, budget=12000)
        packs.append({k: p[k] for k in
                      ("query", "seconds", "pack_chars", "est_tokens",
                       "compression_ratio", "included_count")})
    # determinism + safety checks on a tiny synthetic tree
    import tempfile
    with tempfile.TemporaryDirectory() as td:
        os.makedirs(os.path.join(td, "pkg"))
        open(os.path.join(td, "main.py"), "w").write(
            "from pkg.util import helper\nAPI_KEY='sk-abcdefghijklmnop'\n"
            "def run():\n    return helper()\n")
        open(os.path.join(td, "pkg", "util.py"), "w").write(
            "def helper():\n    return 42\n")
        open(os.path.join(td, ".env"), "w").write("SECRET=never-read-me\n")
        open(os.path.join(td, "blob.bin"), "wb").write(b"\x00\x01\x02")
        sm, _ = build_map(td)
        sp = context_pack(td, "helper run", budget=4000)
    checks = {
        "synthetic_edge_main_to_util": any(
            e["from"] == "main.py" and e["to"].endswith("util.py")
            for e in sm["edges"]),
        "env_never_read": sm["skipped"].get("secret_name", 0) >= 1
                          and "never-read-me" not in sp["pack"],
        "secret_value_redacted": "sk-abcdefghijklmnop" not in sp["pack"],
        "binary_skipped": sm["skipped"].get("unknown_or_binary", 0) >= 1,
        "pack_within_budget": all(p["pack_chars"] <= 12000 for p in packs),
    }
    return {"ok": all(checks.values()), "skill": "repo-bench",
            "root_name": m["root_name"], "files": m["files"],
            "total_bytes": m["total_bytes"], "total_lines": m["total_lines"],
            "edge_count": m["edge_count"], "languages": m["languages"][:6],
            "map_seconds": round(map_s, 4), "packs": packs,
            "checks": checks, "skipped": m["skipped"]}

def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("map", "pack", "bench"):
        p = sub.add_parser(name)
        p.add_argument("--path", required=True)
        if name == "pack":
            p.add_argument("--query", default="")
            p.add_argument("--budget", type=int, default=12000)
    sub.add_parser("status")
    a = ap.parse_args()
    try:
        if a.cmd == "status":
            out = {"ok": True, "available": True, "local_only": True,
                   "skills": ["repo-map", "context-pack"]}
        elif a.cmd == "map":
            out, _ = build_map(a.path)
        elif a.cmd == "pack":
            out = context_pack(a.path, a.query, a.budget)
        else:
            out = bench(a.path)
    except (ValueError, OSError) as e:
        print(json.dumps({"ok": False, "error": str(e)}))
        return 1
    print(json.dumps(out, ensure_ascii=False))
    return 0

if __name__ == "__main__":
    sys.exit(main())
