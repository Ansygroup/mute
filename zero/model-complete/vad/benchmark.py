"""Measured evaluation of zero_vad on planted synthetic audio.

Writes results.json next to this file and prints a summary.
Synthetic only: numbers describe this generator's audio, not real
microphones, rooms, or speakers. See README.md for the honest limits.
"""

from __future__ import annotations

import json
import os
import statistics
import sys
import time

from synth import build
from zero_vad import VadConfig, VoiceActivityDetector, frame_features

# Main suite: counted in the headline denominator.
MAIN = {
    "clean_two_utterances": [("silence", 50, -62), ("speech", 100, -18),
                             ("silence", 60, -62), ("speech", 80, -18),
                             ("silence", 60, -62)],
    "noisy_ambient_-42db": [("noise", 80, -42), ("speech", 100, -18),
                            ("noise", 60, -42), ("speech", 60, -20),
                            ("noise", 80, -42)],
    "internal_pause_bridged": [("silence", 50, -62), ("speech", 50, -18),
                               ("silence", 20, -62), ("speech", 50, -18),
                               ("silence", 60, -62)],
    "long_pause_splits": [("silence", 50, -62), ("speech", 50, -18),
                          ("silence", 50, -62), ("speech", 50, -18),
                          ("silence", 60, -62)],
    "quiet_speech_-38db": [("silence", 50, -62), ("speech", 80, -38),
                           ("silence", 60, -62)],
    "short_blip_and_noise_burst": [("silence", 50, -62), ("speech", 3, -12),
                                   ("silence", 40, -62), ("noise", 30, -12),
                                   ("silence", 60, -62), ("speech", 70, -18),
                                   ("silence", 60, -62)],
    "long_speech_max_split": [("silence", 50, -62), ("speech", 700, -18),
                              ("silence", 60, -62)],
    "speech_at_stream_start_loud": [("speech", 80, -16),
                                    ("silence", 60, -62)],
    "soft_onset_ramp": [("silence", 50, -62), ("ramp", 40, -18),
                        ("speech", 60, -18), ("silence", 60, -62)],
    "fricative_tail": [("silence", 50, -62), ("speech", 60, -18),
                       ("fricative", 15, -20), ("silence", 60, -62)],
    "flavour_b_harmonics": [("silence", 50, -62),
                            ("speech", 100, -18, "flavour_b"),
                            ("silence", 60, -62)],
}

# Probes: expected-weak cases, reported separately, NOT in the headline
# denominator, so the headline number cannot hide them.
PROBES = {
    "fricative_only_-18db": [("silence", 50, -62), ("fricative", 80, -18),
                             ("silence", 60, -62)],
    "very_quiet_speech_-55db": [("silence", 50, -62), ("speech", 80, -55),
                                ("silence", 60, -62)],
    "quiet_speech_at_stream_start_-38db": [("speech", 80, -38),
                                           ("silence", 60, -62)],
    "speech_at_stream_start_-45db": [("speech", 80, -45),
                                     ("silence", 60, -62)],
    "tonal_hum_-30db_no_speech": [("silence", 50, -62), ("hum", 150, -30),
                                  ("silence", 60, -62)],
    "speech_barely_above_noise": [("noise", 80, -35), ("speech", 100, -28),
                                  ("noise", 80, -35)],
}


def run_scenario(parts, seed=7):
    frames, truth = build(parts, seed=seed)
    vad = VoiceActivityDetector(VadConfig())
    segments = []
    for frame in frames:
        segments.extend(vad.push_frame(frame))
    segments.extend(vad.flush())
    return frames, truth, segments, vad


def score(frames, truth, segments):
    n = len(frames)
    truth_pos = [False] * n
    for start, end in truth:
        for i in range(start, end):
            truth_pos[i] = True
    pred_pos = [False] * n
    for seg in segments:
        for i in range(seg.core_start_frame, seg.core_end_frame):
            if 0 <= i < n:
                pred_pos[i] = True
    tp = sum(1 for t, p in zip(truth_pos, pred_pos) if t and p)
    fp = sum(1 for t, p in zip(truth_pos, pred_pos) if p and not t)
    fn = sum(1 for t, p in zip(truth_pos, pred_pos) if t and not p)
    tn = sum(1 for t, p in zip(truth_pos, pred_pos) if not t and not p)

    # Segment-level truth merges planted spans separated by <= min_silence
    # (an internal pause is one utterance); frame scoring above stays raw,
    # so bridged pause frames still count as FP there.
    utterances = []
    for a, b in truth:
        if utterances and a - utterances[-1][1] <= 30:
            utterances[-1] = (utterances[-1][0], b)
        else:
            utterances.append((a, b))

    def overlaps(a_start, a_end, b_start, b_end):
        return a_start < b_end and b_start < a_end

    false_starts = sum(
        1 for s in segments
        if not any(overlaps(s.core_start_frame, s.core_end_frame, a, b)
                   for a, b in utterances))
    missed = sum(
        1 for a, b in utterances
        if not any(overlaps(s.core_start_frame, s.core_end_frame, a, b)
                   for s in segments))
    onset_errors, offset_errors = [], []
    for a, b in utterances:
        hit = [s for s in segments
               if overlaps(s.core_start_frame, s.core_end_frame, a, b)]
        if hit:
            onset_errors.append(abs(hit[0].core_start_frame - a) * 10)
            offset_errors.append(abs(hit[-1].core_end_frame - b) * 10)
    return {"frames": n, "tp": tp, "fp": fp, "fn": fn, "tn": tn,
            "segments_predicted": len(segments),
            "segments_truth": len(utterances),
            "false_starts": false_starts, "missed_segments": missed,
            "onset_errors_ms": onset_errors, "offset_errors_ms": offset_errors}


def runtime():
    frames, _ = build([("silence", 50, -62), ("speech", 100, -18),
                       ("silence", 50, -62)], seed=3)
    features = [frame_features(f) for f in frames]
    reps = 500  # 200 frames * 500 = 100,000 frames per trial

    def trial(push):
        vad = VoiceActivityDetector(VadConfig())
        start = time.perf_counter()
        for _ in range(reps):
            for item in push:
                if isinstance(item, tuple):
                    vad.push_feature(*item)
                else:
                    vad.push_frame(item)
        return time.perf_counter() - start

    frame_times = [trial(frames) for _ in range(3)]
    feature_times = [trial(features) for _ in range(3)]
    total = reps * len(frames)
    frame_us = statistics.median(frame_times) / total * 1e6
    feature_us = statistics.median(feature_times) / total * 1e6
    return {
        "frames_per_trial": total,
        "push_frame_us_per_frame_median_of_3": round(frame_us, 2),
        "push_feature_us_per_frame_median_of_3": round(feature_us, 2),
        "realtime_factor_push_frame": round(10_000 / frame_us),
        "note": "generation excluded; CPython on this VM; 10 ms frame budget",
    }


def main():
    results = {"config": vars(VadConfig()), "main": {}, "probes": {}}
    totals = {"frames": 0, "tp": 0, "fp": 0, "fn": 0, "tn": 0,
              "false_starts": 0, "missed_segments": 0,
              "segments_predicted": 0, "segments_truth": 0}
    onset, offset = [], []
    for name, parts in MAIN.items():
        frames, truth, segments, vad = run_scenario(parts)
        s = score(frames, truth, segments)
        s["candidates_rejected"] = vad.candidates_rejected
        results["main"][name] = s
        for key in totals:
            totals[key] += s[key]
        onset += s["onset_errors_ms"]
        offset += s["offset_errors_ms"]
    totals["frame_accuracy"] = round(
        (totals["tp"] + totals["tn"]) / totals["frames"], 4)
    totals["speech_frame_recall"] = round(
        totals["tp"] / max(1, totals["tp"] + totals["fn"]), 4)
    totals["speech_frame_precision"] = round(
        totals["tp"] / max(1, totals["tp"] + totals["fp"]), 4)
    totals["onset_error_ms_mean"] = round(statistics.mean(onset), 1)
    totals["onset_error_ms_max"] = max(onset)
    totals["offset_error_ms_mean"] = round(statistics.mean(offset), 1)
    totals["offset_error_ms_max"] = max(offset)
    totals["matched_truth_segments"] = len(onset)
    results["main_totals"] = totals

    for name, parts in PROBES.items():
        frames, truth, segments, _ = run_scenario(parts)
        results["probes"][name] = score(frames, truth, segments)

    # Language-irrelevance mechanism check: identical timing/levels, two
    # different harmonic patterns -> identical segmentation expected.
    a = run_scenario(MAIN["clean_two_utterances"])[2]
    b_parts = [("silence", 50, -62), ("speech", 100, -18, "flavour_b"),
               ("silence", 60, -62), ("speech", 80, -18, "flavour_b"),
               ("silence", 60, -62)]
    b = run_scenario(b_parts)[2]
    results["language_mechanism_check"] = {
        "flavour_a_segments": [(s.core_start_frame, s.core_end_frame) for s in a],
        "flavour_b_segments": [(s.core_start_frame, s.core_end_frame) for s in b],
        "identical_segmentation": (
            [(s.core_start_frame, s.core_end_frame) for s in a]
            == [(s.core_start_frame, s.core_end_frame) for s in b]),
        "claim_scope": "mechanism only (energy+ZCR, no language input); "
                       "not evidence about real Arabic or any real speech",
    }

    results["runtime"] = runtime()
    vad = VoiceActivityDetector(VadConfig())
    results["state_size_bytes_approx"] = (
        sys.getsizeof(vad) + sys.getsizeof(vad.__dict__)
        + sys.getsizeof(vad.config))
    results["confirmation_latency_ms"] = VadConfig().min_speech_ms
    results["close_latency_ms"] = VadConfig().min_silence_ms

    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "results.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=2)
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
