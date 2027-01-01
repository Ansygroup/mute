"""Original Zero engineering gate: TDD-before-behaviour, glossary, scope.

Idea-level only, written in-house. No public skill text or code copied.
Stdlib only, no network, no secrets. Synthetic measurement in bench().
"""
import re, time, json

FORBIDDEN = (".env", "secret", "credential", "token.txt", "id_rsa", ".pem", ".key")
COMMON = {"zero", "mute", "blood", "rust", "tdd", "api", "ui", "ci", "pr"}

def check_tdd(plan):
    """plan: dict(behaviour, test_name, red_first, assertion, impl_before_red)"""
    issues = []
    if not plan.get("behaviour"): issues.append("no behaviour statement")
    if not plan.get("test_name"): issues.append("no test name")
    if not plan.get("red_first"): issues.append("test not shown failing first (no red)")
    if not plan.get("assertion"): issues.append("no assertion stated")
    if plan.get("impl_before_red"): issues.append("implementation started before red")
    return {"ok": not issues, "issues": issues}

def check_glossary(text, glossary):
    """Flag capitalised/domain terms used but not defined in glossary."""
    defined = {k.lower() for k in glossary} | COMMON
    terms = set(re.findall(r"\b[A-Z][a-z]+(?:[A-Z][a-z]+)+\b|\b[A-Z]{3,}\b", text))
    undefined = sorted(t for t in terms if t.lower() not in defined)
    return {"ok": not undefined, "undefined": undefined}

def check_scope(files, allowed_prefixes, max_files=12):
    issues = []
    if len(files) > max_files: issues.append(f"too many files: {len(files)}>{max_files}")
    for f in files:
        low = f.lower()
        if any(x in low for x in FORBIDDEN): issues.append(f"forbidden path: {f}")
        if ".." in f: issues.append(f"path escape: {f}")
        elif allowed_prefixes and not any(f.startswith(p) for p in allowed_prefixes):
            issues.append(f"out of scope: {f}")
    return {"ok": not issues, "issues": issues}

def gate(plan, text, glossary, files, allowed_prefixes):
    t, g, s = check_tdd(plan), check_glossary(text, glossary), check_scope(files, allowed_prefixes)
    return {"ok": t["ok"] and g["ok"] and s["ok"], "tdd": t, "glossary": g, "scope": s}

def bench():
    good = {"behaviour": "router escalates unknown language", "test_name": "test_unknown_escalates",
            "red_first": True, "assertion": "route == escalate_big", "impl_before_red": False}
    cases = [
        ("good plan passes", gate(good, "Zero Router uses BloodGate", {"Router": "x", "BloodGate": "y"},
                                  ["zero/router.py"], ["zero/"])["ok"], True),
        ("no red blocked", check_tdd({**good, "red_first": False})["ok"], False),
        ("impl before red blocked", check_tdd({**good, "impl_before_red": True})["ok"], False),
        ("no assertion blocked", check_tdd({**good, "assertion": ""})["ok"], False),
        ("undefined term flagged", check_glossary("Use QuantumFlux here", {})["ok"], False),
        ("defined term passes", check_glossary("Use QuantumFlux here", {"QuantumFlux": "x"})["ok"], True),
        ("out of scope blocked", check_scope(["other/x.py"], ["zero/"])["ok"], False),
        ("secret path blocked", check_scope(["zero/.env"], ["zero/"])["ok"], False),
        ("path escape blocked", check_scope(["zero/../etc/x"], ["zero/"])["ok"], False),
        ("too many files blocked", check_scope([f"zero/{i}.py" for i in range(13)], ["zero/"])["ok"], False),
        ("in scope passes", check_scope(["zero/a.py", "zero/b.py"], ["zero/"])["ok"], True),
        ("empty behaviour blocked", check_tdd({**good, "behaviour": ""})["ok"], False),
    ]
    passed = sum(1 for _, got, want in cases if got == want)
    t0 = time.perf_counter()
    for _ in range(1000):
        gate(good, "Zero Router uses BloodGate", {"Router": "x", "BloodGate": "y"},
             ["zero/router.py"], ["zero/"])
    ms = (time.perf_counter() - t0) * 1000 / 1000
    return {"cases": len(cases), "passed": passed, "ms_per_gate": round(ms, 4),
            "detail": [{"name": n, "got": g, "want": w} for n, g, w in cases]}

if __name__ == "__main__":
    print(json.dumps(bench(), indent=2))
