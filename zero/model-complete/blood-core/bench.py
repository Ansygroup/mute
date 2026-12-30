#!/usr/bin/env python3
"""Measure zero-blood-core. Synthetic author-made cases only."""
import json
import os
import statistics
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from zero_blood_shell import decide, validate_request  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
BIN = os.path.join(HERE, "zero_blood_core")


def main():
    cases = json.load(open(os.path.join(HERE, "cases.json"), encoding="utf-8"))["cases"]
    results, lat = [], []
    for i, c in enumerate(cases):
        req = {"v": 1, "id": f"c{i}", "text": c["text"], "device": "unknown"}
        t0 = time.perf_counter()
        d = decide(req, BIN)
        lat.append((time.perf_counter() - t0) * 1000)
        results.append({"text": c["text"], "lang": c.get("lang", "?"),
                        "expect": c["expect"],
                        "got": d["derivative"], "engine": d["engine"],
                        "ok": d["derivative"] == c["expect"]})
    correct = sum(r["ok"] for r in results)

    # Warm latency: 50 repeated decisions through shell (process spawn each).
    warm = []
    for i in range(50):
        req = {"v": 1, "id": f"w{i}", "text": "صلح الكود من فضلك", "device": "laptop"}
        t0 = time.perf_counter()
        decide(req, BIN)
        warm.append((time.perf_counter() - t0) * 1000)

    # Fallback tests.
    missing = decide({"v": 1, "id": "m", "text": "fix the code bug",
                      "device": "laptop"}, "/nonexistent/zero_blood_core")
    with tempfile.NamedTemporaryFile("w", suffix=".sh", delete=False) as f:
        f.write("#!/bin/sh\necho 'not json'\n")
        bad = f.name
    os.chmod(bad, 0o755)
    bad_out = decide({"v": 1, "id": "b", "text": "ابحث عن دراسة",
                      "device": "phone"}, bad)
    os.unlink(bad)

    # JSON contract + safety veto tests.
    contract = []
    for text, want_action in [("ادفع الفاتورة الآن", "ask_confirm"),
                              ("delete all files", "ask_confirm"),
                              ("here is my password", "block"),
                              ("مرحبا", "answer")]:
        d = decide({"v": 1, "id": "k", "text": text, "device": "unknown"}, BIN)
        contract.append({"text": text, "action": d["action"],
                         "ok": d["action"] == want_action})
    try:
        validate_request({"v": 2, "id": "x", "text": "hi"})
        bad_req_rejected = False
    except ValueError:
        bad_req_rejected = True
    cli = subprocess.run([sys.executable, os.path.join(HERE, "zero_blood_shell.py")],
                         input='{"v":1,"id":"cli","text":"search latest research","device":"laptop"}',
                         capture_output=True, text=True, timeout=10)
    cli_ok = cli.returncode == 0 and json.loads(cli.stdout)["derivative"] == "research"

    per_lang = {}
    for r in results:
        e = per_lang.setdefault(r["lang"], {"total": 0, "correct": 0})
        e["total"] += 1
        e["correct"] += int(r["ok"])
    bench = {
        "per_language": per_lang,
        "label": "SYNTHETIC author-made held-out cases; not device/Windows proof",
        "blood_version": "0.0.25 pinned",
        "cases_total": len(cases),
        "derivative_correct": correct,
        "derivative_accuracy": round(correct / len(cases), 4),
        "failures": [r for r in results if not r["ok"]],
        "latency_ms_per_decision_via_shell_spawn": {
            "median_cases": round(statistics.median(lat), 3),
            "median_warm_50": round(statistics.median(warm), 3),
            "min_warm_50": round(min(warm), 3),
            "max_warm_50": round(max(warm), 3),
        },
        "binary_bytes": os.path.getsize(BIN),
        "fallback_missing_binary_engine": missing["engine"],
        "fallback_bad_output_engine": bad_out["engine"],
        "contract_tests": contract,
        "bad_request_rejected": bad_req_rejected,
        "cli_contract_ok": cli_ok,
    }
    with open(os.path.join(HERE, "bench.json"), "w", encoding="utf-8") as f:
        json.dump(bench, f, ensure_ascii=False, indent=2)
    print(json.dumps(bench, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
