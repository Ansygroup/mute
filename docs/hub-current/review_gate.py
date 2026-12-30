#!/usr/bin/env python3
"""Original Mute builder/reviewer/decision gate. Stdlib only, zero cost.
Checks a work report for the stations Mute already uses in PCP:
builder named, reviewer different from builder, owner decision gate,
evidence, denominator, blocked/next. Keyword scan is approximate:
it proves report shape, not work quality."""
import json, re, statistics, time
from pathlib import Path

STATIONS = {
    "builder": r"instinct|muse|بنبني|اتبنى|build",
    "reviewer": r"يراجع|مراجعة|ينقد|review|critique",
    "decision_gate": r"أنسي|ansy|كارت|ارفعوا|موافقة|decision",
    "evidence": r"sha256|bytes|id \d|قياس|مقاس|evidence|نتائج",
    "denominator": r"\d+\s*/\s*\d+|المقام|denominator",
    "blocked_next": r"blocked|next|التالي|لسه|مو خالص|واقف",
}

def check(text):
    low = text.lower()
    return {k: bool(re.search(p, low)) for k, p in STATIONS.items()}

def main():
    root = Path.home() / "workspace"
    files = [
        "zero-ecc-added/ECC-ADDED.md",
        "mute-argus-idea/ARGUS-IDEA.md",
        "mute-phone-huashu-added/HUASHU-ADDED.md",
        "zero-tinyasr-idea/TINYASR-IDEA.md",
        "zero-hidden-teacher/HIDDEN-TEACHER.md",
        "zero-generation-ready/GENERATION-READY.md",
        "mute-phone-finish-app-now/FINISH-APP-NOW.md",
        "hub-everything-index/START-HERE-ZERO.md",
        "hub-everything-index/START-HERE-MUTE-PHONE.md",
    ]
    rows, times = [], []
    for rel in files:
        text = (root / rel).read_text(encoding="utf-8", errors="ignore")
        t0 = time.perf_counter()
        got = check(text)
        times.append((time.perf_counter() - t0) * 1000)
        rows.append({"file": rel, "stations": got,
                     "score": sum(got.values()), "of": len(STATIONS)})
    out = {
        "reports": len(rows),
        "complete": sum(1 for r in rows if r["score"] == r["of"]),
        "mean_score": round(statistics.mean(r["score"] for r in rows), 2),
        "of": len(STATIONS),
        "median_ms": round(statistics.median(times), 3),
        "missing_counts": {k: sum(1 for r in rows if not r["stations"][k])
                           for k in STATIONS},
        "rows": rows,
        "note": "keyword shape check on real reports, not quality proof",
    }
    Path(__file__).with_name("results.json").write_text(
        json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: out[k] for k in
          ("reports", "complete", "mean_score", "of", "median_ms",
           "missing_counts")}, ensure_ascii=False))

if __name__ == "__main__":
    main()
