"""Zero internal-agent batch gate (original, in-house, stdlib only).

Ansy 2026-12-29: the engineering skill lives inside; an internal agent
uses it, not the user. Wires zero_engineering checks into an agent
task-card flow: intake -> gate -> implement -> evidence -> review ->
ready_for_card. It never pushes/merges/publishes; ready_for_card only
means a human approval card may be requested. No network/secrets.
Synthetic measurement in bench().
"""
import re, time, json

FORBIDDEN = (".env", "secret", "credential", "token.txt", "id_rsa", ".pem", ".key")
COMMON = {"zero", "mute", "blood", "rust", "tdd", "api", "ui", "ci", "pr"}
STAGES = ["intake", "gate", "implement", "evidence", "review", "ready_for_card"]
REQUIRED = ["agent", "project", "behaviour", "test_name", "assertion",
            "denominator", "evidence_label", "limits", "rollback"]

def check_card(card):
    """Fail-closed task-card gate. Returns ok + named issues."""
    issues = []
    for f in REQUIRED:
        if not str(card.get(f, "")).strip():
            issues.append(f"missing {f}")
    if not card.get("red_first"):
        issues.append("test not shown failing first (no red)")
    if card.get("impl_before_red"):
        issues.append("implementation started before red")
    if card.get("evidence_label") not in ("synthetic", "real", "mixed"):
        issues.append("evidence_label must be synthetic|real|mixed")
    if card.get("evidence_label") == "real" and not card.get("evidence_source"):
        issues.append("real evidence needs a named source")
    # glossary: CamelCase/acronym terms in behaviour must be defined
    defined = {k.lower() for k in card.get("glossary", {})} | COMMON
    terms = set(re.findall(r"\b[A-Z][a-z]+(?:[A-Z][a-z]+)+\b|\b[A-Z]{3,}\b",
                           card.get("behaviour", "")))
    for t in sorted(terms):
        if t.lower() not in defined:
            issues.append(f"undefined term: {t}")
    # scope: allowed prefixes, file cap, forbidden/escape paths
    files, prefixes = card.get("files", []), card.get("allowed_prefixes", [])
    if not files:
        issues.append("no files declared")
    if len(files) > 12:
        issues.append(f"too many files: {len(files)}>12")
    for f in files:
        low = f.lower()
        if any(x in low for x in FORBIDDEN):
            issues.append(f"forbidden path: {f}")
        elif ".." in f:
            issues.append(f"path escape: {f}")
        elif prefixes and not any(f.startswith(p) for p in prefixes):
            issues.append(f"out of scope: {f}")
    return {"ok": not issues, "issues": issues}

def advance(card, to_stage):
    """One-step stage transitions only; gate guards implement,
    evidence guards review. No stage ever pushes or merges."""
    cur = card.get("stage", "intake")
    if to_stage not in STAGES or cur not in STAGES:
        return {"ok": False, "issues": ["unknown stage"]}
    if STAGES.index(to_stage) != STAGES.index(cur) + 1:
        return {"ok": False, "issues": [f"stage skip {cur}->{to_stage}"]}
    if to_stage in ("gate", "implement"):
        g = check_card(card)
        if not g["ok"]:
            return {"ok": False, "issues": g["issues"]}
    if to_stage == "review" and not card.get("evidence"):
        return {"ok": False, "issues": ["no evidence attached"]}
    if to_stage == "ready_for_card" and not card.get("reviewer"):
        return {"ok": False, "issues": ["no reviewer named"]}
    card["stage"] = to_stage
    return {"ok": True, "stage": to_stage,
            "note": "ready_for_card != pushed; Ansy card still required"
                    if to_stage == "ready_for_card" else ""}

def good_card():
    return {"agent": "zero-code", "project": "zero",
            "behaviour": "Router escalates unknown language via BloodGate",
            "test_name": "test_unknown_escalates", "red_first": True,
            "assertion": "route == escalate_big", "impl_before_red": False,
            "denominator": "294 held-out cases, 19 languages",
            "evidence_label": "synthetic", "evidence": "bench.json 71/105",
            "limits": "author lexicon; unseen languages weak",
            "rollback": "revert batch commit", "reviewer": "instinct",
            "glossary": {"Router": "x", "BloodGate": "y"},
            "files": ["zero/router.py"], "allowed_prefixes": ["zero/"],
            "stage": "intake"}

def bench():
    cases = []
    def add(name, got, want): cases.append((name, got, want))
    add("good card passes gate", check_card(good_card())["ok"], True)
    for field in REQUIRED:
        c = good_card(); c[field] = ""
        add(f"missing {field} blocked", check_card(c)["ok"], False)
    c = good_card(); c["red_first"] = False
    add("no red blocked", check_card(c)["ok"], False)
    c = good_card(); c["impl_before_red"] = True
    add("impl before red blocked", check_card(c)["ok"], False)
    c = good_card(); c["evidence_label"] = "vibes"
    add("unlabelled evidence blocked", check_card(c)["ok"], False)
    c = good_card(); c["evidence_label"] = "real"
    add("real w/o source blocked", check_card(c)["ok"], False)
    c = good_card(); c["behaviour"] += " QuantumFlux"
    add("undefined term blocked", check_card(c)["ok"], False)
    c = good_card(); c["files"] = ["zero/.env"]
    add("secret path blocked", check_card(c)["ok"], False)
    c = good_card(); c["files"] = ["other/x.py"]
    add("out of scope blocked", check_card(c)["ok"], False)
    c = good_card(); c["files"] = [f"zero/{i}.py" for i in range(13)]
    add("too many files blocked", check_card(c)["ok"], False)
    # flow: full walk reaches ready_for_card, never pushes
    c = good_card(); walk = [advance(c, s)["ok"] for s in STAGES[1:]]
    add("full walk ok", all(walk) and c["stage"] == "ready_for_card", True)
    c = good_card()
    add("stage skip blocked", advance(c, "implement")["ok"], False)
    c = good_card(); c["stage"] = "evidence"; c["evidence"] = ""
    add("review w/o evidence blocked", advance(c, "review")["ok"], False)
    c = good_card(); c["stage"] = "review"; c["reviewer"] = ""
    add("ready w/o reviewer blocked", advance(c, "ready_for_card")["ok"], False)
    passed = sum(1 for _, g, w in cases if g == w)
    t0 = time.perf_counter()
    for _ in range(1000):
        check_card(good_card())
    ms = (time.perf_counter() - t0) * 1000 / 1000
    return {"cases": len(cases), "passed": passed, "ms_per_gate": round(ms, 4),
            "detail": [{"name": n, "got": g, "want": w} for n, g, w in cases]}

if __name__ == "__main__":
    print(json.dumps(bench(), indent=2))
