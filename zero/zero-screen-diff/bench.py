"""Bench for screen_patch_diff. SYNTHETIC frames, MEASURED timings.

Run: python3 bench.py
Writes bench_results.json next to this file and prints a table.

Honesty labels:
- Frames, streams and expected labels are synthetic (drawn rectangles,
  seeded noise). Skip percentages describe these synthetic streams only;
  they are not a claim about a real phone or real apps.
- Milliseconds are measured on this machine with time.perf_counter.
  They are not device numbers: a phone CPU and a native port will differ.
- The baseline is "vision on every frame". No vision model is run here,
  so no vision latency or cost is measured or claimed.
"""

from __future__ import annotations

import json
import platform
import statistics
import sys
import time
from pathlib import Path

import synth
from screen_patch_diff import ScreenPatchDiffer, compare, tile_fingerprints

W, H = 390, 844
BASE = synth.base_screen(W, H)
PRIVATE_RECT = (16, H - 160, 160, 120)


def labelled_cases():
    """(name, expected_needs_vision, actual_needs_vision, reason)"""
    typed_word = synth.with_glyphs(BASE, W, H, count=8, y=200)
    short_word = synth.with_glyphs(BASE, W, H, count=4, y=200)
    scrolled = synth.shift_up(BASE, W, H, dy=120)
    cases = []

    def add(name, expected, decision):
        cases.append((name, expected, decision.needs_vision, decision.reason))

    add("identical", False, compare(BASE, BASE, W, H))
    add("noise_amplitude_3", False,
        compare(BASE, synth.add_noise(BASE, 3, seed=1), W, H))
    add("typing_word", True, compare(BASE, typed_word, W, H))
    add("cursor_blink_1_tile", False,
        compare(BASE, synth.with_glyphs(BASE, W, H, 1, y=200), W, H))
    add("scroll_120px", True, compare(BASE, scrolled, W, H))
    add("video_noise_tree_unreliable", True,
        compare(BASE, synth.random_region(BASE, W, H, (0, 200, W, 300), 7),
                W, H, prev_tree="player", curr_tree="player",
                tree_reliable=False))
    add("tree_unchanged_despite_scroll", False,
        compare(BASE, scrolled, W, H, prev_tree="a\nb", curr_tree="a\nb"))
    add("private_only_change", False,
        compare(BASE, synth.invert_region(BASE, W, H, PRIVATE_RECT),
                W, H, private_rects=[PRIVATE_RECT]))
    add("private_plus_scroll", True,
        compare(BASE, synth.invert_region(scrolled, W, H, PRIVATE_RECT),
                W, H, private_rects=[PRIVATE_RECT]))
    add("low_battery_short_word", False,
        compare(BASE, short_word, W, H, battery_level=0.15))
    add("low_battery_scroll", True,
        compare(BASE, scrolled, W, H, battery_level=0.15))
    add("charging_low_battery_short_word", True,
        compare(BASE, short_word, W, H, battery_level=0.05, charging=True))

    # Stateful: transient flash must never trigger; sustained must.
    differ = ScreenPatchDiffer()
    differ.observe(BASE, W, H, tree_text="home")
    flash = differ.observe(typed_word, W, H, tree_text="flash")
    back = differ.observe(BASE, W, H, tree_text="home again")
    cases.append(("hysteresis_transient_flash", False,
                  flash.needs_vision or back.needs_vision, back.reason))

    differ = ScreenPatchDiffer()
    differ.observe(BASE, W, H, tree_text="home")
    differ.observe(typed_word, W, H, tree_text="typed")
    sustained = differ.observe(typed_word, W, H, tree_text="typed")
    cases.append(("hysteresis_sustained_typing", True,
                  sustained.needs_vision, sustained.reason))
    return cases


def run_stream(frames):
    """frames: list of dicts for observe(). Returns (vision_calls, total)."""
    differ = ScreenPatchDiffer()
    calls = 0
    for frame in frames:
        if differ.observe(**frame).needs_vision:
            calls += 1
    return calls, len(frames)


def streams():
    noise = [synth.add_noise(BASE, 3, seed=i) for i in range(5)]
    static = [dict(frame=noise[i % 5], width=W, height=H, tree_text="home")
              for i in range(60)]
    typing = [dict(frame=synth.with_glyphs(BASE, W, H, min(i, 20), y=200),
                   width=W, height=H, tree_text=f"typed {min(i, 20)}")
              for i in range(30)]
    scroll = [dict(frame=synth.shift_up(BASE, W, H, dy=i * 40),
                   width=W, height=H, tree_text=f"scroll {i}")
              for i in range(20)]
    video = [dict(frame=synth.random_region(BASE, W, H, (0, 200, W, 300), 100 + i),
                  width=W, height=H, tree_text="player", tree_reliable=False)
             for i in range(20)]
    private = [dict(frame=synth.invert_region(BASE, W, H, PRIVATE_RECT)
                    if i % 2 else BASE,
                    width=W, height=H, tree_text=f"private {i}",
                    private_rects=[PRIVATE_RECT])
               for i in range(30)]

    mixed = []
    mixed += [dict(frame=noise[i % 5], width=W, height=H, tree_text="home")
              for i in range(40)]                                   # reading
    mixed += [dict(frame=synth.with_glyphs(BASE, W, H, min(i, 16), y=200),
                   width=W, height=H, tree_text=f"typed {min(i, 16)}")
              for i in range(20)]                                   # typing
    last_typed = synth.with_glyphs(BASE, W, H, 16, y=200)
    mixed += [dict(frame=last_typed, width=W, height=H,
                   tree_text="typed 16") for _ in range(20)]        # reading
    for step in range(1, 6):                                        # scroll + settle
        frame = synth.shift_up(last_typed, W, H, dy=step * 80)
        mixed += [dict(frame=frame, width=W, height=H,
                       tree_text=f"scroll {step}") for _ in range(4)]
    settled = synth.shift_up(last_typed, W, H, dy=400)
    mixed += [dict(frame=synth.invert_region(settled, W, H, PRIVATE_RECT)
                   if i % 2 else settled,
                   width=W, height=H, tree_text=f"private {i}",
                   private_rects=[PRIVATE_RECT])
              for i in range(10)]                                   # private churn
    mixed += [dict(frame=settled, width=W, height=H,
                   tree_text="settled") for _ in range(10)]         # reading

    return {
        "static_60": static,
        "typing_30": typing,
        "scroll_20": scroll,
        "video_like_20": video,
        "private_churn_30": private,
        "mixed_session_120": mixed,
    }


def time_ms(fn, repeats):
    samples = []
    for _ in range(5):
        start = time.perf_counter()
        for _ in range(repeats):
            fn()
        samples.append((time.perf_counter() - start) / repeats * 1000.0)
    return round(statistics.median(samples), 3)


def timing():
    results = {}
    for width, height, repeats in [(390, 844, 100), (1080, 2400, 30)]:
        frame = synth.base_screen(width, height)
        differ = ScreenPatchDiffer()
        differ.observe(frame, width, height, tree_text="home")
        results[f"{width}x{height}"] = {
            "fingerprint_ms_per_frame": time_ms(
                lambda: tile_fingerprints(frame, width, height, 16, 2), repeats),
            "observe_static_ms_per_frame": time_ms(
                lambda: differ.observe(frame, width, height, tree_text="home"),
                repeats),
        }
    return results


def main():
    cases = labelled_cases()
    false_skip = [c for c in cases if c[1] and not c[2]]
    false_trigger = [c for c in cases if not c[1] and c[2]]

    print("== Labelled synthetic cases (stateless unless noted) ==")
    for name, expected, actual, reason in cases:
        mark = "ok " if expected == actual else "MISS"
        print(f"{mark} {name:38s} expected={expected!s:5s} got={actual!s:5s} {reason}")
    print(f"false_skip={len(false_skip)}/{len(cases)} "
          f"false_trigger={len(false_trigger)}/{len(cases)}")

    print("\n== Synthetic streams vs always-vision baseline ==")
    stream_results = {}
    for name, frames in streams().items():
        calls, total = run_stream(frames)
        skipped = round(100.0 * (1 - calls / total), 1) if total else 0.0
        stream_results[name] = {
            "frames": total, "vision_calls": calls,
            "baseline_always_vision": total, "skipped_percent": skipped,
        }
        print(f"{name:20s} frames={total:4d} vision_calls={calls:3d} "
              f"skipped={skipped:.1f}%")

    print("\n== Measured timing on this machine (synthetic frames) ==")
    timing_results = timing()
    for size, values in timing_results.items():
        print(f"{size:12s} fingerprint={values['fingerprint_ms_per_frame']:.3f} ms/frame "
              f"observe_static={values['observe_static_ms_per_frame']:.3f} ms/frame")

    payload = {
        "kind": "synthetic_frames_measured_timing",
        "python": sys.version.split()[0],
        "platform": platform.platform(),
        "labelled_cases": [
            {"name": n, "expected": e, "actual": a, "reason": r}
            for n, e, a, r in cases
        ],
        "false_skip": len(false_skip),
        "false_trigger": len(false_trigger),
        "streams": stream_results,
        "timing_ms_per_frame": timing_results,
        "notes": [
            "Frames/streams/labels are synthetic; skip % is not a real-device claim.",
            "Timings measured here in CPython; not phone numbers.",
            "No vision model was run; baseline is vision on every frame.",
        ],
    }
    out = Path(__file__).with_name("bench_results.json")
    out.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(f"\nwrote {out.name} ({out.stat().st_size} bytes)")
    return 1 if (false_skip or false_trigger) else 0


if __name__ == "__main__":
    raise SystemExit(main())
