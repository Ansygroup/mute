"""Slice 4: evidence-loop gate wired into batch-gate prototype.

Original in-house glue (stdlib only, no network/secrets/push). Imports
Loop from ~/workspace/zero-deepgraph-idea/zero_evidence_loop.py and
check_card/advance/good_card from
~/workspace/zero-skills-internal/zero_batch_gate.py by file path;
neither original is modified.

Rule (Ansy 2026-12-29): a claim is UNTESTED until measured. It may
never be asserted as supported before a recorded test. A refuted
claim is recorded in the ledger as rejected, never hidden; a batch
that still asserts a refuted claim is blocked. Contradiction edges
are preserved. Synthetic measurement in bench() only.
"""
import importlib.util, json, time
from pathlib import Path

def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, Path(path).expanduser())
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    return mod

_loop = _load("zero_evidence_loop", "~/workspace/zero-deepgraph-idea/zero_evidence_loop.py")
_gate = _load("zero_batch_gate", "~/workspace/zero-skills-internal/zero_batch_gate.py")
Loop, check_card, advance, good_card = _loop.Loop, _gate.check_card, _gate.advance, _gate.good_card

class EvidenceGate:
    """Ledger of claims for one batch. Append-only verdicts."""
    def __init__(self):
        self.loop = Loop(); self.ledger = []
    def add_claim(self, cid, claim, source, asserted=True):
        self.loop.read(cid, claim, source)
        self.ledger.append({"id": cid, "claim": claim, "source": source,
                            "asserted": bool(asserted), "verdict": "untested"})
    def link(self, a, b, rel):  # supports | contradicts, preserved as-is
        self.loop.map(a, b, rel)
    def measure(self, cid, result):
        """Record a preregistered boolean measurement, then judge."""
        self.loop.test(cid, result)
        verdict = self.loop.judge(cid)
        for row in self.ledger:
            if row["id"] == cid:
                row["verdict"] = verdict
                row["disposition"] = "kept" if verdict == "supported" else "rejected-recorded"
        return verdict
    def verdict(self, cid):
        return self.loop.judge(cid)  # untested until measure() ran
    def open_questions(self):
        return self.loop.ask()
    def check(self):
        """Fail-closed: asserted+untested or asserted+refuted blocks."""
        issues = []
        for row in self.ledger:
            v = self.verdict(row["id"]); row["verdict"] = v
            if row["asserted"] and v == "untested":
                issues.append(f"claim {row['id']} untested: measure before asserting")
            if row["asserted"] and v == "refuted":
                issues.append(f"claim {row['id']} refuted but still asserted: record as rejected, do not ship")
            if v == "refuted":
                row["disposition"] = "rejected-recorded"  # never deleted/hidden
        return {"ok": not issues, "issues": issues,
                "ledger": [dict(r) for r in self.ledger],
                "edges": [list(e) for e in self.loop.edges],
                "open_questions": self.open_questions()}

def advance_with_evidence(card, eg, to_stage):
    """Batch gate first; evidence gate guards review + ready_for_card."""
    if to_stage in ("review", "ready_for_card"):
        ev = eg.check()
        if not ev["ok"]:
            return {"ok": False, "issues": ev["issues"], "ledger": ev["ledger"]}
    return advance(card, to_stage)

def bench():
    cases = []
    def add(name, got, want): cases.append((name, got, want))
    # 1 untested claim blocks review, verdict stays untested (never true)
    c = good_card(); c["stage"] = "evidence"
    eg = EvidenceGate(); eg.add_claim("c1", "router 90% on unseen", "bench-A")
    r = advance_with_evidence(c, eg, "review")
    add("untested asserted blocks review", r["ok"], False)
    add("untested verdict not supported", eg.verdict("c1"), "untested")
    add("stage unchanged on block", c["stage"], "evidence")
    # 2 measured-supported claim passes review + ready_for_card
    eg.measure("c1", True)
    add("supported after measure", eg.verdict("c1"), "supported")
    add("review passes when measured", advance_with_evidence(c, eg, "review")["ok"], True)
    add("ready passes when measured", advance_with_evidence(c, eg, "ready_for_card")["ok"], True)
    # 3 refuted asserted claim blocks; recorded, not hidden
    c2 = good_card(); c2["stage"] = "evidence"
    eg2 = EvidenceGate(); eg2.add_claim("c2", "blood TLS safe for secrets", "idea")
    eg2.measure("c2", False)
    add("refuted asserted blocks review", advance_with_evidence(c2, eg2, "review")["ok"], False)
    led = eg2.check()["ledger"]
    add("refuted kept in ledger as rejected", (len(led), led[0]["verdict"], led[0]["disposition"]),
        (1, "refuted", "rejected-recorded"))
    # 4 refuted but no longer asserted: batch may proceed, record stays
    eg2.ledger[0]["asserted"] = False
    add("rejected-recorded does not block", advance_with_evidence(c2, eg2, "review")["ok"], True)
    add("rejected still in ledger after pass", eg2.check()["ledger"][0]["verdict"], "refuted")
    # 5 contradiction edge preserved; open question = unsupported claim
    eg3 = EvidenceGate()
    eg3.add_claim("a", "x", "s1"); eg3.add_claim("b", "y", "s2")
    eg3.link("a", "b", "supports"); eg3.link("b", "a", "contradicts")
    chk = eg3.check()
    add("contradiction edge preserved", ["b", "a", "contradicts"] in chk["edges"], True)
    add("open questions named", chk["open_questions"], ["a"])
    # 6 batch gate still enforced through the wrapper (bad card blocked)
    bad = good_card(); bad["stage"] = "gate"; bad["red_first"] = False
    add("batch gate still blocks no-red", advance_with_evidence(bad, eg, "implement")["ok"], False)
    # 7 no claims at all: evidence gate passes (nothing asserted)
    c3 = good_card(); c3["stage"] = "evidence"
    add("no claims passes review", advance_with_evidence(c3, EvidenceGate(), "review")["ok"], True)
    passed = sum(1 for _, g, w in cases if g == w)
    t0 = time.perf_counter()
    for _ in range(1000):
        e = EvidenceGate(); e.add_claim("k", "v", "s"); e.measure("k", True); e.check()
    ms = (time.perf_counter() - t0) * 1000 / 1000
    return {"cases": len(cases), "passed": passed, "ms_per_evidence_gate": round(ms, 4),
            "label": "synthetic author-made",
            "detail": [{"name": n, "got": str(g), "want": str(w)} for n, g, w in cases]}

if __name__ == "__main__":
    print(json.dumps(bench(), indent=2))
