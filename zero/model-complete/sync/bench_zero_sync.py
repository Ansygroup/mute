#!/usr/bin/env python3
"""Measured bench for zero_sync. ALL data synthetic (seeded); timings
measured on this machine at run time. The routing/recall gain uses a
constructed vocabulary shift (small-device docs in synonym words,
canonical queries) -- it proves the sync plumbing moves useful
prototype signal, it is NOT field accuracy. Run:
  python3 bench_zero_sync.py [--out bench_result.json]"""
import argparse, json, os, random, statistics, tempfile, time
from zero_sync import (VOCAB, Consent, GraphStore, apply_delta,
                       commit_export, prepare_delta)

ALL = Consent(True, ("aggregates", "prototypes", "confidence"))
DOMAINS = ["security", "code", "media", "game", "research", "data"]
SYNONYMS = {  # small-device shifted vocab, disjoint from VOCAB queries
    "security": "shield guard lock watch patrol ward".split(),
    "code": "gadget widget sprocket doodad gizmo contraption".split(),
    "media": "reel frame canvas echo reel2 canvas2".split(),
    "game": "arena avatar quest2 realm sprite2 level2".split(),
    "research": "inquiry dossier findings probe2 archive2".split(),
    "data": "ledger matrix rows2 columns2 tally".split(),
}
PRIVATE = "PRIVATEMARKERXYZ"


def median_ms(fn, reps):
    ts = []
    for _ in range(reps):
        t0 = time.perf_counter()
        fn()
        ts.append((time.perf_counter() - t0) * 1000)
    return {"p50_ms": round(statistics.median(ts), 3),
            "min_ms": round(min(ts), 3), "max_ms": round(max(ts), 3),
            "reps": reps}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="")
    args = ap.parse_args()
    rng = random.Random(20261229)
    tmp = tempfile.TemporaryDirectory()
    out = {"component": "zero-sync", "date": "2026-12-29",
           "data": "synthetic only (seed 20261229), no real user data",
           "timing": "measured on this machine at run time",
           "caveat": "routing/recall gain is a constructed vocab-shift "
                     "mechanism test, not field accuracy"}

    # ---- big Zero: canonical-vocab corpus --------------------------
    big = GraphStore(os.path.join(tmp.name, "big.db"))
    big_docs = []
    for d in DOMAINS:
        for i in range(200):
            body = " ".join(rng.choice(VOCAB[d]) for _ in range(16))
            big_docs.append((f"big:{d}:{i}", f"{PRIVATE} {d} {i}",
                             f"{PRIVATE} {body}", [d],
                             round(rng.uniform(0.6, 0.98), 3)))
    t0 = time.perf_counter()
    big.bulk_add_documents(big_docs)
    out["big_ingest"] = {"docs": len(big_docs),
                         "seconds_measured": round(
                             time.perf_counter() - t0, 3),
                         **big.stats()}

    # ---- persistence reload ----------------------------------------
    h = big.content_hash()
    big_path = big.path
    big.close()

    def reload_once():
        s = GraphStore(big_path)
        assert s.content_hash() == h
        s.close()
    out["persistence_reload"] = {
        "docs": len(big_docs), "hash_match": True,
        "includes": "open + full content-hash verify + close "
                    "(not bare open)",
        **median_ms(reload_once, 9)}
    big = GraphStore(big_path)

    # ---- delta vs full ---------------------------------------------
    delta = prepare_delta(big, ALL)
    full = big.full_export_local()
    out["delta_vs_full"] = {
        "delta_bytes_measured": len(delta.payload),
        "full_graph_bytes_measured_local_only": len(full),
        "db_file_bytes_measured": big.stats()["db_bytes"],
        "delta_pct_of_full": round(100 * len(delta.payload) / len(full), 3),
        "report": {k: v for k, v in delta.report.items()
                   if not k.startswith("_")},
        "private_marker_in_delta": PRIVATE.encode() in delta.payload,
        "bounded_1024_bytes": len(prepare_delta(
            big, ALL, max_bytes=1024).payload)}
    commit_export(big, delta)
    # small follow-up change -> much smaller second delta
    for i in range(6):
        big.add_document(f"big:code:new{i}", "t", "python function bug",
                         tags=["code"], conf=0.9)
    d2 = prepare_delta(big, ALL)
    out["incremental_delta"] = {
        "new_docs": 6, "delta_bytes_measured": len(d2.payload),
        "vs_first_delta_pct": round(
            100 * len(d2.payload) / max(1, len(delta.payload)), 2),
        "report": {k: v for k, v in d2.report.items()
                   if not k.startswith("_")},
        "conf_delta_present": json.loads(d2.payload)["conf"]}

    # ---- consent-off leak check ------------------------------------
    leaks = {}
    for name, c in [("none", None), ("default", Consent()),
                    ("revoked", Consent(False, ("aggregates",))),
                    ("expired", Consent(True, ("aggregates",),
                                        expires_at=time.time() - 1)),
                    ("malformed", {"granted": "yes",
                                   "scopes": ["aggregates"]})]:
        leaks[name] = len(prepare_delta(big, c).payload)
    out["consent_off_leak_bytes"] = {**leaks,
                                     "total": sum(leaks.values())}

    # ---- small Zero: routing/recall before vs after sync -----------
    small = GraphStore(os.path.join(tmp.name, "small.db"))
    small_docs, truth = [], {}
    for d in DOMAINS:
        for i in range(50):
            body = " ".join(rng.choice(SYNONYMS[d]) for _ in range(12))
            did = f"small:{d}:{i}"
            small_docs.append((did, f"memo {i}", body, [d], 0.9))
            truth[did] = d
    small.bulk_add_documents(small_docs)
    queries = [((" ".join(rng.sample(VOCAB[d], 3))), d)
               for d in DOMAINS for _ in range(20)]

    def evaluate(store):
        route_ok = recall5 = 0
        for q, d in queries:
            route_ok += store.route(q)["primary"] == d
            hits = store.retrieve(q, k=5)
            recall5 += any(truth.get(h["id"]) == d for h in hits)
        return {"route_accuracy": round(route_ok / len(queries), 4),
                "recall_at_5": round(recall5 / len(queries), 4),
                "queries": len(queries)}
    before = evaluate(small)
    apply_rep = apply_delta(small, delta.payload)
    after = evaluate(small)
    dup_rep = apply_delta(small, delta.payload)
    out["sync_effect_synthetic"] = {
        "small_docs": len(small_docs), "before": before, "after": after,
        "apply_report": apply_rep, "reapply_duplicate": dup_rep,
        "route_latency_after_20_queries_total": median_ms(
            lambda: [small.route(q) for q, _ in queries[:20]], 5)}
    out["small_stats"] = small.stats()
    big.close(); small.close()
    tmp.cleanup()
    print(json.dumps(out, indent=1))
    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(out, fh, indent=1)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
