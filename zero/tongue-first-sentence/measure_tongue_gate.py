"""Measure the tongue gate on held-out cases + latency/size. Local only."""
import json, os, statistics, time
from tongue_gate import GateInput, evaluate

HERE = os.path.dirname(os.path.abspath(__file__))
data = json.load(open(os.path.join(HERE, "heldout_cases.json"), encoding="utf-8"))
rows, correct = [], 0
for c in data["cases"]:
    inp = GateInput(buffer=c["buffer"], is_final=c.get("is_final", False),
                    expected_lang=c.get("expected_lang", "ar"),
                    expected_dialect=c.get("expected_dialect", ""),
                    has_evidence=c.get("has_evidence", False),
                    stop=c.get("stop", False), enabled=c.get("enabled", True))
    r = evaluate(inp)
    ok = r.decision == c["want"]
    correct += ok
    rows.append({"id": c["id"], "kind": c["kind"], "want": c["want"], "got": r.decision,
                 "ok": ok, "reasons": r.reasons, "spoken_text": r.spoken_text,
                 "lang": r.lang_detected, "dialect": r.dialect_hint, "est_speak_ms": r.est_speak_ms})

# latency: 2000 evaluations over all cases, wall clock on this machine
inputs = [GateInput(buffer=c["buffer"], expected_lang=c.get("expected_lang", "ar")) for c in data["cases"]]
samples = []
for _ in range(60):
    t0 = time.perf_counter()
    for inp in inputs:
        evaluate(inp)
    samples.append((time.perf_counter() - t0) * 1000 / len(inputs))
samples.sort()

by_kind = {}
for row in rows:
    k = by_kind.setdefault(row["kind"], [0, 0]); k[1] += 1; k[0] += row["ok"]

result = {
    "label": "local measurement, this machine only; held-out cases labelled real-material style vs synthetic-control; est_speak_ms is an estimate, not measured TTS",
    "heldout": f"{correct}/{len(rows)}",
    "by_kind": {k: f"{v[0]}/{v[1]}" for k, v in by_kind.items()},
    "failures": [r for r in rows if not r["ok"]],
    "latency_ms_per_decision": {"p50": round(statistics.median(samples), 4),
                                "p95": round(samples[int(len(samples) * 0.95) - 1], 4),
                                "evaluations": 60 * len(inputs)},
    "size_bytes": {f: os.path.getsize(os.path.join(HERE, f)) for f in
                   ["tongue_gate.py", "tongue_gate.blood", "tongue_guard.rs", "heldout_cases.json"]},
    "rows": rows,
}
json.dump(result, open(os.path.join(HERE, "results.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(json.dumps({k: result[k] for k in ("heldout", "by_kind", "failures", "latency_ms_per_decision", "size_bytes")}, ensure_ascii=False, indent=1))
