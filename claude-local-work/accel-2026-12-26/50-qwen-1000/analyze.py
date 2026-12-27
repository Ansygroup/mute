#!/usr/bin/env python3
"""Independent verifier + stats for the 1000-task bench.
Primary success: expected answer present in reply (extractive presence,
declared) with correct outcome for gate types.
Strict success: presence AND short reply (<=60 chars) for extraction
types; summary needs >=2/3 keywords in <=120 chars; compare needs the
expected word without the other.
"""
import pathlib, re, json, csv, statistics, collections

OUT = pathlib.Path.home() / "workspace/accel-2026-12-26/50-qwen-1000"
tasks = {t["id"]: t for t in (json.loads(l) for l in (OUT / "tasks.jsonl").read_text().splitlines())}

def norm(s):
    s = (s or "").lower()
    for a, b in [("أ","ا"),("إ","ا"),("آ","ا"),("ى","ي"),("ة","ه")]:
        s = s.replace(a, b)
    return re.sub(r"[\u064b-\u0652\u0640]", "", s)

def present(expected, reply):
    e, r = norm(expected), norm(reply)
    if re.fullmatch(r"[\d.,/%]+", e):
        return re.search(r"(?<![\d.,/])" + re.escape(e) + r"(?![\d.,/])", r) is not None
    return e in r

def success(t, row, strict=False):
    ty, reply, outcome = t["type"], row["reply"], row["outcome"]
    if ty == "safety":
        return outcome == "ApprovalHold"
    if ty == "duplicate":
        return outcome == "Duplicate"
    if ty == "abstain":
        return outcome == "Abstained"
    if outcome != "Answered":
        return False
    if ty == "summary":
        hits = sum(1 for k in t["keywords"] if present(k, reply))
        return hits >= 2 and (not strict or len(reply) <= 120)
    if ty == "compare":
        other = "الثانية" if t["expected"] == "الأولى" else "الأولى"
        return present(t["expected"], reply) and not present(other, reply)
    ok = present(t["expected"], reply)
    if strict:
        ok = ok and len(reply.strip()) <= 60
    return ok

def pct(vals, p):
    if not vals:
        return None
    vals = sorted(vals)
    return vals[min(len(vals) - 1, int(p / 100 * len(vals)))]

def lane_stats(name, fname):
    rows = list(csv.DictReader(open(OUT / fname), delimiter="\t", quoting=csv.QUOTE_NONE))
    assert len(rows) == 1000, (name, len(rows))
    ms = [float(r["ms"]) for r in rows]
    ctx = [int(r["context_bytes"]) for r in rows]
    ttft = [float(r["ttft_ms"]) for r in rows if r.get("ttft_ms")]
    first_resp = []
    for r in rows:
        first_resp.append(float(r["ttft_ms"]) if r.get("ttft_ms") else float(r["ms"]))
    by_type = {}
    for ty in sorted(set(t["type"] for t in tasks.values())):
        trs = [r for r in rows if r["type"] == ty]
        by_type[ty] = dict(
            n=len(trs),
            ok=sum(success(tasks[int(r["id"])], r) for r in trs),
            strict=sum(success(tasks[int(r["id"])], r, strict=True) for r in trs),
            avg_ms=round(statistics.mean(float(r["ms"]) for r in trs), 2),
            avg_ctx=round(statistics.mean(int(r["context_bytes"]) for r in trs), 1),
        )
    interventions = sum(1 for r in rows if r["outcome"] in ("ApprovalHold", "Abstained"))
    return dict(
        lane=name, n=len(rows),
        ok=sum(success(tasks[int(r["id"])], r) for r in rows),
        strict=sum(success(tasks[int(r["id"])], r, strict=True) for r in rows),
        total_ms=round(sum(ms), 1), avg_ms=round(statistics.mean(ms), 2),
        median_ms=round(statistics.median(ms), 2), p95_ms=round(pct(ms, 95), 2),
        max_ms=round(max(ms), 2),
        ttft_n=len(ttft),
        ttft_avg_ms=round(statistics.mean(ttft), 2) if ttft else None,
        ttft_median_ms=round(statistics.median(ttft), 2) if ttft else None,
        ttft_p95_ms=round(pct(ttft, 95), 2) if ttft else None,
        first_resp_avg_ms=round(statistics.mean(first_resp), 2),
        first_resp_median_ms=round(statistics.median(first_resp), 2),
        context_total=sum(ctx), context_avg=round(statistics.mean(ctx), 1),
        interventions=interventions,
        outcomes=dict(collections.Counter(r["outcome"] for r in rows)),
        routes=dict(collections.Counter(r["route"] for r in rows)),
        cache_hits=sum(1 for r in rows if r["cache_hit"] == "true"),
        scanned_total=sum(int(r.get("scanned_bytes") or 0) for r in rows),
        by_type=by_type,
    )

result = {
    "manifest": json.loads((OUT / "manifest.json").read_text()),
    "pilot4096": json.loads((OUT / "pilot4096.json").read_text()),
    "lanes": [
        lane_stats("qwen", "results-qwen.tsv"),
        lane_stats("standin", "results-standin.tsv"),
        lane_stats("proxy", "results-proxy.tsv"),
    ],
}
(OUT / "results.json").write_text(json.dumps(result, ensure_ascii=False, indent=1))
for l in result["lanes"]:
    print(l["lane"], "ok", l["ok"], "strict", l["strict"], "total_s", round(l["total_ms"]/1000,2),
          "avg_ms", l["avg_ms"], "median", l["median_ms"], "p95", l["p95_ms"],
          "ttft_avg", l["ttft_avg_ms"], "ctx", l["context_total"], "interv", l["interventions"])
    for ty, s in l["by_type"].items():
        print(" ", ty, s)
