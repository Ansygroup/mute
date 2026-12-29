#!/usr/bin/env python3
"""Synthetic bench: pipeline vs naive baseline. All inputs invented;
timings measured locally. Baseline = vision on every frame event, all
8 specialists + shared loaded every event, full graph sync every event.
Run: python3 bench.py --out bench_results.json"""
import argparse
import json
import statistics
import time

from zero_pipeline import ZeroPipeline, SPECIALISTS, SHARED, LOAD_ALL_MB
from zero_sync import Consent

W, H = 192, 384
PRIVATE = [(20, 300, 80, 40)]


def frame(blocks=()):
    buf = bytearray([40]) * (W * H)
    for x, y, w, h, v in blocks:
        for row in range(y, min(y + h, H)):
            buf[row * W + x: row * W + x + w] = bytes([v]) * w
    return bytes(buf)


BASE = frame([(10, 10, 60, 30, 120)])
CHANGED = frame([(10, 10, 60, 30, 120), (0, 150, W, 160, 220)])
PRIV = frame([(10, 10, 60, 30, 120), (20, 300, 80, 40, 250)])
CONSENT = Consent(True, ("aggregates", "prototypes", "confidence"))
ALL_ENERGY = SHARED["energy_units"] + sum(
    s["energy_units"] for s in SPECIALISTS.values())


def scenarios(n=600):
    """Deterministic synthetic mix (seeded by index, no randomness)."""
    texts = ["fix this python bug in the function",
             "صلح خطأ الكود في بايثون",
             "check this password phishing security audit",
             "summarise this video clip",
             "design a logo poster",
             "hello, how are you"]
    for i in range(n):
        kind = i % 10
        ev = dict(text=texts[i % len(texts)], battery_pct=80, online=True,
                  consent=CONSENT if i % 2 == 0 else None)
        if kind in (0, 1, 2, 3):        # static screen, tree unchanged
            ev.update(frame=BASE, width=W, height=H, tree_text="home")
        elif kind in (4, 5):            # real public change (alternate)
            ev.update(frame=CHANGED if (i // 10) % 2 == 0 else BASE,
                      width=W, height=H, tree_text=f"view-{i}")
        elif kind == 6:                 # private-only churn
            ev.update(frame=PRIV if (i // 10) % 2 == 0 else BASE,
                      width=W, height=H, tree_text="bank",
                      private_rects=PRIVATE)
        elif kind == 7:                 # low battery text request
            ev.update(battery_pct=8)
        elif kind == 8:                 # offline
            ev.update(online=False)
        # kind 9: plain online text request
        yield ev


def pct(values, q):
    values = sorted(values)
    return round(values[min(len(values) - 1, int(q * len(values)))], 3)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="bench_results.json")
    ap.add_argument("--events", type=int, default=600)
    args = ap.parse_args()

    p = ZeroPipeline("iphone11_4gb")
    for i in range(30):  # synthetic local graph so sync has content
        p.remember(f"python function bug debug note {i}", tags=("code",))
    p.prime_screen(BASE, W, H, tree_text="home")
    full_sync_bytes = len(p.store.full_export_local())

    lat, ack_lat, blood_lat = [], [], []
    vision_calls = frame_events = 0
    energy = resident_peak = sync_bytes = escalations = 0
    arabic_applied = arabic_errors = 0
    blood_applied = blood_fallback = blood_errors = 0
    safety_blocks = safety_confirms = 0
    t0 = time.perf_counter()
    for ev in scenarios(args.events):
        s = time.perf_counter()
        t = p.decide(**ev)
        lat.append((time.perf_counter() - s) * 1000)
        ack_lat.append(t["ack_latency_ms"])
        if ev.get("frame") is not None:
            frame_events += 1
            vision_calls += 1 if t["vision"]["needed"] else 0
        energy += t["experts"]["energy_units"]
        resident_peak = max(resident_peak, t["experts"]["resident_mb"])
        sync_bytes += t["sync"]["bytes"]
        escalations += 1 if t["escalation"]["escalate_to_big_zero"] else 0
        arabic_applied += 1 if t["arabic"]["applied"] else 0
        arabic_errors += 1 if t["arabic"]["error"] else 0
        blood_applied += 1 if t["blood_core"]["applied"] else 0
        blood_fallback += 1 if t["blood_core"]["engine"] == "fallback" else 0
        blood_errors += 1 if t["blood_core"]["error"] else 0
        blood_lat.append(t["blood_core"]["took_ms"])
        safety_blocks += 1 if t["safety"]["action"] == "block" else 0
        safety_confirms += 1 if t["safety"]["needs_confirmation"] else 0
    wall = time.perf_counter() - t0
    resident_stats = p.blood_stats()
    p.close()

    n = args.events
    result = {
        "basis": "SYNTHETIC scenarios (invented mix/frames/texts); timings "
                 "measured locally in CPython; energy/RAM are the router's "
                 "synthetic planning units, not device measurements",
        "events": n, "frame_events": frame_events,
        "vision": {"pipeline_calls": vision_calls,
                   "baseline_always_vision_calls": frame_events,
                   "avoided": frame_events - vision_calls,
                   "avoided_pct": round(100 * (frame_events - vision_calls)
                                        / max(1, frame_events), 1)},
        "expert_load_proxy_energy_units": {
            "pipeline_total": round(energy, 1),
            "baseline_all_experts_total": round(ALL_ENERGY * n, 1),
            "pipeline_pct_of_baseline": round(100 * energy / (ALL_ENERGY * n), 1),
            "peak_resident_mb_pipeline": resident_peak,
            "load_all_mb_baseline": LOAD_ALL_MB},
        "sync_bytes": {"pipeline_total": sync_bytes,
                       "baseline_full_sync_total": full_sync_bytes * n,
                       "full_graph_bytes_once": full_sync_bytes,
                       "note": "pipeline delta prepared (not sent) only on "
                               "consented online events; uncommitted delta "
                               "re-prepares identically, so repeats count"},
        "escalations_to_big_zero": escalations,
        "arabic_router": {"hint_applied_events": arabic_applied,
                          "failsafe_error_events": arabic_errors,
                          "note": "Arabic-script text in the synthetic "
                                  "mix only; English events never reach "
                                  "the Arabic router"},
        "blood_core": {"hint_applied_events": blood_applied,
                       "shell_fallback_events": blood_fallback,
                       "failsafe_error_events": blood_errors,
                       "safety_block_events": safety_blocks,
                       "needs_confirmation_events": safety_confirms,
                       "took_ms_p50": pct(blood_lat, 0.50),
                       "took_ms_p95": pct(blood_lat, 0.95),
                       "resident_stats": resident_stats,
                       "note": "global lane consulted after the ack on "
                               "every event; one warm resident Blood "
                               "process for the pipeline lifetime via "
                               "the Python safety shell (no spawn per "
                               "decision); block events (password text "
                               "in the mix) prepare no sync delta"},
        "decision_latency_ms": {"p50": pct(lat, 0.50), "p95": pct(lat, 0.95),
                                "ack_p50": pct(ack_lat, 0.50),
                                "ack_p95": pct(ack_lat, 0.95)},
        "wall_seconds": round(wall, 3),
    }
    with open(args.out, "w") as f:
        json.dump(result, f, indent=2, ensure_ascii=False)
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
