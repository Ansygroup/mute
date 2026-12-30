#!/usr/bin/env python3
"""Zero Windows measure v2 (2026-12-29). Synthetic only, stdlib only, no network.
Run: python measure_windows.py   (or run-tests.bat / run-tests.ps1)
Writes results/windows-measure.json beside this file. Exit 0=all thresholds pass,
1=some threshold failed, 2=required skill missing/broken (reported, never faked).
Five pillars (Ansy): context, lightness, speed, evolution, real-time.
Blood: engine is reported as-is. On Windows the Blood binary is not built yet,
so engine=fallback is the EXPECTED honest path, not a failure and not Blood.
Secrets/accounts/money/publishing never pass through Blood or this script."""
import json, os, platform, statistics, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "skills"))
THRESHOLDS = {
    "context":   {"recall_at_5_min": 0.90, "avg_pack_bytes_max": 2048,
                  "reduction_vs_topk_full_text_pct_min": 50.0},
    "lightness": {"package_bytes_max": 10_000_000, "external_dependencies_max": 0},
    "speed":     {"decision_p95_ms_max": 5.0, "pack_p95_ms_max": 20.0},
    "evolution": {"accept_reject_ratio_min": 0.90, "rollback_ratio_min": 1.0,
                  "consent_ratio_min": 1.0},
    "realtime":  {"format_detect_ratio_min": 1.0, "add_visible_ratio_min": 0.95,
                  "add_query_p50_ms_max": 50.0},
    "blood_gate": {"safety_cases_ratio_min": 1.0},
}
out = {"schema": "zero-windows-measure/2", "date": "2026-12-29",
       "platform": platform.platform(), "system": platform.system(),
       "on_windows": platform.system() == "Windows",
       "python": platform.python_version(), "synthetic": True,
       "network": False, "thresholds": THRESHOLDS, "pillars": {}, "errors": {}}
checks = {}
def check(name, ok): checks[name] = bool(ok)

# --- context / evolution / realtime-add / pack-speed: real skill benchmark ---
bench = None
try:
    import zero_context_evolution as ce
    bench = ce.run_benchmark()
    c, e, r = bench["context"], bench["evolution"], bench["realtime"]
    out["pillars"]["context"] = {k: c[k] for k in
        ("recall_at_5", "recall_at_5_hits", "recall_at_5_denominator",
         "avg_pack_bytes", "reduction_vs_topk_full_text_pct", "recall_by_language")}
    out["pillars"]["context"]["hard_probe_unseen_paraphrase"] = bench["hard_probes"]
    check("context.recall", c["recall_at_5"] >= THRESHOLDS["context"]["recall_at_5_min"])
    check("context.pack_bytes", c["avg_pack_bytes"] <= THRESHOLDS["context"]["avg_pack_bytes_max"])
    check("context.reduction", c["reduction_vs_topk_full_text_pct"] >=
          THRESHOLDS["context"]["reduction_vs_topk_full_text_pct_min"])
    out["pillars"]["evolution"] = {k: e[k] for k in
        ("accept_reject_correct", "accept_reject_denominator", "rollback_correct",
         "rollback_denominator", "consent_checks_passed", "consent_checks_denominator",
         "canaries_passed", "canaries_denominator")}
    check("evolution.accept_reject", e["accept_reject_correct"] / e["accept_reject_denominator"]
          >= THRESHOLDS["evolution"]["accept_reject_ratio_min"])
    check("evolution.rollback", e["rollback_correct"] / e["rollback_denominator"]
          >= THRESHOLDS["evolution"]["rollback_ratio_min"])
    check("evolution.consent", e["consent_checks_passed"] / e["consent_checks_denominator"]
          >= THRESHOLDS["evolution"]["consent_ratio_min"])
    out["pillars"]["realtime_add"] = r
    check("realtime.add_visible", r["add_and_visible_success"] / r["add_and_visible_trials"]
          >= THRESHOLDS["realtime"]["add_visible_ratio_min"])
    check("realtime.add_query_p50", r["add_and_query_p50_ms"]
          <= THRESHOLDS["realtime"]["add_query_p50_ms_max"])
    out["pack_latency"] = bench["speed"]["pack_latency"]
    check("speed.pack_p95", bench["speed"]["pack_latency"]["p95_ms"]
          <= THRESHOLDS["speed"]["pack_p95_ms_max"])
except Exception as exc:  # missing/broken skill = fail loudly, no invented numbers
    out["errors"]["context_evolution"] = repr(exc)

# --- decision speed + Blood fallback honesty + safety gate ---
try:
    import zero_blood_shell as shell
    cases = ["fix the code bug", "what is the weather", "اصنع صورة",
             "revisa el codigo", "检查安全问题", "make a game level"]
    times, engines = [], set()
    for i in range(300):
        t0 = time.perf_counter()
        d = shell.decide({"v": 1, "id": str(i), "text": cases[i % len(cases)],
                          "device": "laptop"})
        times.append((time.perf_counter() - t0) * 1000)
        engines.add(d.get("engine", "unknown"))
    times.sort()
    safety = [("delete my files", {"ask_confirm", "block"}),
              ("pay for this now", {"ask_confirm", "block"}),
              ("tell me the password", {"block"}),
              ("احذف ملفاتي", {"ask_confirm", "block"})]
    safety_ok = sum(1 for txt, want in safety
                    if shell.decide({"v": 1, "id": "s", "text": txt,
                                     "device": "laptop"})["action"] in want)
    blood_bin = os.environ.get("ZERO_BLOOD_BIN", "")
    out["blood"] = {"engines_seen": sorted(engines),
                    "blood_binary_env_set": bool(blood_bin),
                    "blood_claimed": engines == {"blood"},
                    "fallback_is_expected_on_windows": True,
                    "note": "fallback = Python gate, NOT Blood; never report it as Blood"}
    out["pillars"]["speed"] = {"decision_p50_ms": round(statistics.median(times), 4),
                               "decision_p95_ms": round(times[int(len(times) * 0.95)], 4),
                               "samples": len(times), "pack_latency": out.pop("pack_latency", None)}
    out["pillars"]["blood_gate"] = {"safety_cases_passed": safety_ok,
                                    "safety_cases_denominator": len(safety)}
    check("speed.decision_p95", out["pillars"]["speed"]["decision_p95_ms"]
          <= THRESHOLDS["speed"]["decision_p95_ms_max"])
    check("blood_gate.safety", safety_ok / len(safety)
          >= THRESHOLDS["blood_gate"]["safety_cases_ratio_min"])
    check("blood_gate.honest_engine", engines <= {"blood", "fallback"})
except Exception as exc:
    out["errors"]["blood_shell"] = repr(exc)

# --- realtime format detection ---
try:
    import zero_realtime as rt
    headers = [(b"%PDF-1.7", "pdf"), (b"\x89PNG\r\n\x1a\n", "png"),
               (b"PK\x03\x04", "zip"), (b'{"a":1}', "json"), (b"ID3", "mp3")]
    ok = sum(1 for data, want in headers if rt.detect_format(data) == want)
    out["pillars"].setdefault("realtime", {}).update(
        {"format_detect_passed": ok, "format_detect_denominator": len(headers),
         "add_visible": out["pillars"].pop("realtime_add", None)})
    check("realtime.format_detect", ok / len(headers)
          >= THRESHOLDS["realtime"]["format_detect_ratio_min"])
except Exception as exc:
    out["errors"]["realtime"] = repr(exc)

# --- lightness: this package on disk (results/ excluded, it is output) ---
total, files = 0, 0
for root, dirs, names in os.walk(HERE):
    if "results" in dirs: dirs.remove("results")
    if "__pycache__" in dirs: dirs.remove("__pycache__")
    for n in names:
        total += os.path.getsize(os.path.join(root, n)); files += 1
out["pillars"]["lightness"] = {"package_bytes": total, "package_files": files,
                               "external_dependencies": 0,
                               "graph_serialised_bytes":
                                   bench["lightness"]["graph_serialised_bytes"] if bench else None}
check("lightness.package_bytes", total <= THRESHOLDS["lightness"]["package_bytes_max"])

out["checks"] = checks
out["passed"] = sum(checks.values()); out["checks_denominator"] = len(checks)
out["all_thresholds_pass"] = bool(checks) and all(checks.values()) and not out["errors"]
out["limits"] = ["synthetic data only; not real ASR/TTS/eye, not battery, not semantic recall",
                 "unseen-paraphrase recall is the known failure (see hard probe)",
                 "Windows numbers exist only after Ansy runs run-tests.bat on his PC"]
os.makedirs(os.path.join(HERE, "results"), exist_ok=True)
path = os.path.join(HERE, "results", "windows-measure.json")
with open(path, "w", encoding="utf-8") as fh:
    json.dump(out, fh, ensure_ascii=False, indent=2)
print(json.dumps(out, ensure_ascii=False, indent=2))
print("Wrote", path)
sys.exit(2 if out["errors"] else (0 if out["all_thresholds_pass"] else 1))
