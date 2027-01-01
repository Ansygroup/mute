"""Measure the contract: test denominator, detection, selection, latency.

Synthetic only, stdlib only, no host probing. Prints JSON; also writes
RESULTS.json next to this file. Latency is this machine, this run --
labelled as such, never a realtime product claim.
"""
from __future__ import annotations

import io
import json
import statistics
import sys
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from zero_media_adapter import (  # noqa: E402
    FORMATS, Capability, Platform, builtin_adapters, detect_format,
    select_adapter,
)
from zero_media_adapter.contract import timed_select_and_detect  # noqa: E402
from zero_media_adapter.synthetic import synthetic_samples  # noqa: E402

FULL = {"vision_ocr": True, "vision_label": True, "speech_in": True,
        "speech_out": True, "camera": True, "mic": True,
        "realtime": True, "languages": ("en-US", "ar-EG", "zh-Hant-TW")}


def run_tests() -> dict:
    suite = unittest.defaultTestLoader.discover(
        str(ROOT / "tests"), pattern="test_*.py")
    stream = io.StringIO()
    result = unittest.TextTestRunner(stream=stream, verbosity=0).run(suite)
    return {
        "tests_run": result.testsRun,
        "failures": len(result.failures),
        "errors": len(result.errors),
        "skipped": len(result.skipped),
        "passed": result.testsRun - len(result.failures)
        - len(result.errors) - len(result.skipped),
    }


def detection_matrix() -> dict:
    samples = synthetic_samples()
    with_hint = without_hint = 0
    per_format = {}
    for fmt in FORMATS:
        data, hint = samples[fmt]
        ok_hint = detect_format(data, hint).format == fmt
        ok_bare = detect_format(data).format == fmt
        with_hint += ok_hint
        without_hint += ok_bare
        per_format[fmt] = {"with_hint": ok_hint, "without_hint": ok_bare,
                           "bytes": len(data)}
    return {"formats": len(FORMATS), "correct_with_hint": with_hint,
            "correct_without_hint": without_hint, "per_format": per_format}


def selection_scenarios() -> dict:
    scenarios = []
    for platform in ("apple", "android", "windows", "linux", "web"):
        scenarios.append((
            f"{platform}_full",
            {"platform": platform, **FULL}, Platform(platform),
            frozenset({Capability.VISION_OCR, Capability.SPEECH_IN,
                       Capability.REALTIME}),
            f"{platform}-vision-speech" if platform != "linux"
            else "linux-local-runtime"))
    scenarios[-1] = ("web_full", scenarios[-1][1], Platform.WEB,
                     scenarios[-1][3], "web-speech-capture")
    scenarios += [
        ("unknown_platform", {"platform": "toaster", **FULL},
         Platform.UNKNOWN, frozenset({Capability.VISION_OCR}),
         "fallback-text-file"),
        ("no_platform", {}, Platform.APPLE,
         frozenset({Capability.FILE_INTAKE}), "fallback-text-file"),
        ("linux_partial", {"platform": "linux", "vision_ocr": True},
         Platform.LINUX,
         frozenset({Capability.VISION_OCR, Capability.SPEECH_IN}),
         "linux-local-runtime"),
        ("android_file_only", {"platform": "android", **FULL},
         Platform.ANDROID, frozenset({Capability.FILE_INTAKE}),
         "android-vision-speech"),
    ]
    rows, correct = [], 0
    for name, env, platform, required, expected in scenarios:
        sel = select_adapter(builtin_adapters(env), platform=platform,
                             required=required, language="ar-EG",
                             format_in="png", format_out="mp3")
        got = sel.adapter.descriptor.name if sel.adapter else None
        ok = got == expected
        correct += ok
        rows.append({"scenario": name, "expected": expected, "got": got,
                     "ok": ok, "score": sel.score,
                     "missing": sorted(c.value for c in sel.missing),
                     "fallback_used": sel.fallback_used})
    return {"scenarios": len(rows), "correct": correct, "rows": rows}


def latency(rounds: int = 2000) -> dict:
    adapters = builtin_adapters({"platform": "apple", **FULL})
    samples = list(synthetic_samples().values())
    for i in range(100):  # warmup, unmeasured (first-call effects)
        data, _hint = samples[i % len(samples)]
        timed_select_and_detect(
            adapters, data, platform=Platform.APPLE,
            required=frozenset({Capability.VISION_OCR}),
            language="en", format_in="png", format_out="mp3")
        detect_format(data)
    times_ms: list[float] = []
    for i in range(rounds):
        data, hint = samples[i % len(samples)]
        _, _, ms = timed_select_and_detect(
            adapters, data, platform=Platform.APPLE,
            required=frozenset({Capability.VISION_OCR,
                                Capability.SPEECH_IN}),
            language="ar-EG", format_in="png", format_out="mp3")
        times_ms.append(ms)
    times_ms.sort()
    def pct(p: float) -> float:
        return times_ms[min(len(times_ms) - 1,
                            int(round(p / 100 * len(times_ms))) - 1)]
    # Pure detection latency, separately.
    det_ms: list[float] = []
    for i in range(rounds):
        data, hint = samples[i % len(samples)]
        start = time.perf_counter()
        detect_format(data, hint)
        det_ms.append((time.perf_counter() - start) * 1000.0)
    det_ms.sort()
    return {
        "rounds": rounds,
        "select_plus_detect_ms": {
            "p50": round(statistics.median(times_ms), 4),
            "p95": round(pct(95), 4),
            "max": round(times_ms[-1], 4),
        },
        "detect_only_ms": {
            "p50": round(statistics.median(det_ms), 4),
            "p95": round(det_ms[int(0.95 * len(det_ms)) - 1], 4),
            "max": round(det_ms[-1], 4),
        },
        "note": "contract overhead only; no model inference measured",
    }


def main() -> int:
    report = {
        "piece": "zero-media-adapter 6/7",
        "synthetic_only": True,
        "tests": run_tests(),
        "detection": detection_matrix(),
        "selection": selection_scenarios(),
        "latency": latency(),
    }
    (ROOT / "RESULTS.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    ok = (report["tests"]["failures"] == 0
          and report["tests"]["errors"] == 0
          and report["detection"]["correct_without_hint"] == len(FORMATS)
          and report["selection"]["correct"]
          == report["selection"]["scenarios"])
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
