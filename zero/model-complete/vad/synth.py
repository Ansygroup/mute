"""Deterministic synthetic audio with planted ground truth.

Original test-data generator for zero_vad. Everything is generated from
seeded arithmetic in this file; no recorded audio, no external assets.

Frame kinds (10 ms, 160 samples @ 16 kHz):
  silence   very low white noise
  noise     white noise at a chosen level (ambient / burst)
  speech    harmonic stack with formant-like weights, level jitter
  fricative loud white noise (high ZCR, like a sustained /s/)
  ramp      speech whose level ramps up from near-silence (soft onset)

Speech "flavours" only change the harmonic weights (two arbitrary
formant sets, labelled flavour_a / flavour_b). They are NOT recordings
of any language; they exist to check that segmentation depends on
energy/ZCR, not on which harmonic pattern is present.
"""

from __future__ import annotations

import math
import random

SAMPLE_RATE = 16_000
FRAME_SAMPLES = 160  # 10 ms


def _scale_to_db(samples: list[float], target_db: float) -> list[float]:
    rms = math.sqrt(sum(x * x for x in samples) / len(samples))
    if rms == 0.0:
        return samples
    gain = (10.0 ** (target_db / 20.0)) / rms
    return [x * gain for x in samples]


def _noise_frame(rng: random.Random, level_db: float) -> list[float]:
    return _scale_to_db([rng.uniform(-1.0, 1.0) for _ in range(FRAME_SAMPLES)],
                        level_db)


def _speech_frame(rng: random.Random, frame_index: int, level_db: float,
                  flavour: str) -> list[float]:
    # Slowly drifting pitch, two arbitrary formant weight sets.
    f0 = 120.0 + 25.0 * math.sin(frame_index * 0.11)
    if flavour == "flavour_b":
        weights = [(1, 1.0), (2, 0.4), (5, 0.8), (9, 0.5), (14, 0.25)]
    else:
        weights = [(1, 1.0), (3, 0.7), (6, 0.45), (11, 0.3), (16, 0.15)]
    start = frame_index * FRAME_SAMPLES
    out = []
    for i in range(FRAME_SAMPLES):
        t = (start + i) / SAMPLE_RATE
        # Syllable-rate amplitude modulation, kept shallow so frame
        # energy stays speech-like (real speech dips deeper: a limit).
        am = 0.85 + 0.15 * math.sin(2.0 * math.pi * 4.0 * t)
        value = am * sum(w * math.sin(2.0 * math.pi * f0 * h * t)
                         for h, w in weights)
        out.append(value)
    jitter_db = rng.uniform(-1.5, 1.5)
    return _scale_to_db(out, level_db + jitter_db)


def build(parts, seed: int = 7):
    """parts: list of (kind, frame_count, level_db[, flavour]).

    Returns (frames, truth_intervals) where truth_intervals are
    [start_frame, end_frame) spans planted as speech (speech/ramp/
    fricative kinds). Fricative counts as speech in the truth so its
    rejection is measured as a miss, not hidden.
    """
    rng = random.Random(seed)
    frames: list[list[float]] = []
    truth: list[tuple[int, int]] = []
    index = 0
    for part in parts:
        kind, count, level_db = part[0], part[1], part[2]
        flavour = part[3] if len(part) > 3 else "flavour_a"
        start = index
        for k in range(count):
            if kind in ("silence", "noise", "fricative"):
                jitter = rng.uniform(-1.0, 1.0)
                frames.append(_noise_frame(rng, level_db + jitter))
            elif kind in ("speech", "hum"):
                # "hum" is tonal interference: same waveform family as
                # speech but NOT planted speech in the truth.
                frames.append(_speech_frame(rng, index, level_db, flavour))
            elif kind == "ramp":
                frac = k / max(1, count - 1)
                level = -50.0 + frac * (level_db + 50.0)
                frames.append(_speech_frame(rng, index, level, flavour))
            else:
                raise ValueError(f"unknown kind {kind!r}")
            index += 1
        if kind in ("speech", "ramp", "fricative"):
            truth.append((start, index))
    # Merge adjacent truth spans (e.g. ramp flowing into speech).
    merged: list[tuple[int, int]] = []
    for span in truth:
        if merged and span[0] == merged[-1][1]:
            merged[-1] = (merged[-1][0], span[1])
        else:
            merged.append(span)
    return frames, merged
