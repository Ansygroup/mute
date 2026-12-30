# Zero VAD — original speech segmentation skill (piece 2/7)

Streaming voice-activity detection written from scratch for Zero.
No copied code, assets, or text from any other project; the only
borrowed thing is the *idea* that resuming after a forced segment
split is an edge case worth handling (implemented originally here).

## What it does

- 10 ms frames → two features: RMS energy (dBFS) + zero-crossing rate.
- 200 ms calibration estimates the noise floor (median); voiced frames
  louder than −40 dBFS bypass calibration so speech at t=0 survives.
- Hysteresis: start needs noise floor +10 dB (min −48 dBFS), continue
  needs +5 dB (min −53 dBFS). Noise floor adapts (EMA) only while idle.
- ZCR gate (≤ 0.40) rejects white-noise-like frames. Loud high-ZCR
  frames may *continue* confirmed speech up to 200 ms (fricative tail)
  but can never start or confirm a segment.
- Min speech 100 ms (clicks/blips suppressed), min silence 300 ms
  (internal pauses bridged, longer pauses split), max segment 3 s.
- **Resume-on-split-frame:** if the frame after the 3 s cap is speech,
  the continuation segment opens on that exact frame, already
  confirmed — no re-confirmation delay, no dropped frame, no double
  count, segments contiguous. Silence at the cap creates no empty
  continuation. A 50 ms tail after the cap survives (tested).
- Pre-roll 200 ms: segments report `start_frame` (with pre-roll) and
  `core_start_frame`/`core_end_frame`; pre-roll never overlaps the
  previous segment; continuations get zero pre-roll.
- O(1) state (~336 bytes shallow-measured), no audio retained.

## Plug-in

```python
from zero_vad import VoiceActivityDetector, VadConfig

vad = VoiceActivityDetector(VadConfig())      # defaults above
for frame in mic_frames_10ms_float_pcm:       # 160 samples @ 16 kHz
    for seg in vad.push_frame(frame):         # closed segments only
        send_to_recogniser(seg.start_ms, seg.core_end_ms, seg.continued)
for seg in vad.flush():                       # end of stream
    send_to_recogniser(seg.start_ms, seg.core_end_ms, seg.continued)

# Small on-device front end that already computes features:
vad.push_feature(energy_db=-21.3, zcr=0.08)
```

The caller owns the audio ring buffer for pre-roll samples; the VAD
only emits frame indices. Format decoding/resampling to 16 kHz float
PCM is upstream and **not** included.

## Measured (synthetic only — `python3 benchmark.py`, `results.json`)

Main suite: 11 planted scenarios, **3,278 frames** denominator,
15 truth utterances, 16 predicted segments (the 7 s utterance splits
into 3 by design).

| metric | value |
|---|---|
| frame accuracy | 0.9921 (TP 1742 / FP 20 / FN 6 / TN 1510) |
| speech-frame recall / precision | 0.9966 / 0.9886 |
| onset error (14 matched) | mean 2.1 ms, max 30 ms (soft ramp onset) |
| offset error | mean 0 ms, max 0 ms |
| false starts | 0 |
| missed segments | 1 — the planted 30 ms blip, rejected by min-speech on purpose |
| FP frames | all 20 are the bridged 200 ms internal pause |
| FN frames | 3 = blip, 3 = ramp frames below threshold |
| runtime | 15–42 µs/frame `push_frame` across runs on this shared VM (median-of-3 × 100k frames per run; exact last run in `results.json`) — always >200× realtime vs the 10 ms budget; ~2–4 µs/frame `push_feature` |
| confirmation / close latency | 100 ms / 300 ms (onset timestamp backdated + 200 ms pre-roll) |

Tests: 18 unit tests, all passing (`python3 -m unittest`), including
split contiguity, split-tail survival, exact-cap ending, pause
straddling the cap, pause exactly at min-silence, fricative tail.

### Probes — expected-weak cases, outside the headline denominator

| probe | result |
|---|---|
| fricative-only −18 dB (80 frames) | **missed entirely** (ZCR gate) |
| very quiet speech −55 dBFS | **missed** (below absolute start floor) |
| speech at stream start −45 dBFS | **missed** (calibration poisons floor; −38 dBFS bypass works) |
| tonal hum −30 dB, no speech | **1 false start**, 150 FP frames |
| speech −28 dB over noise −35 dB (7 dB SNR) | **missed** |
| quiet speech at start −38 dBFS | detected from frame 0 |

### Language-irrelevance check

Identical timing/levels with two different harmonic patterns produce
identical segmentation ([50,150), [210,290) both). That proves the
*mechanism* takes no language input (energy + ZCR only). It is **not**
evidence about real Arabic — or any real — speech.

## Critique vs the legendary realtime bar

- **Instant:** compute is a non-issue (>200× realtime in CPython), but
  endpointing is the latency: 100 ms to confirm, 300 ms of silence
  before a segment closes. A legendary turn-taking feel needs an
  earlier candidate-start event for streaming partials and adaptive
  endpointing; neither exists here yet.
- **Global / Arabic:** unproven. Arabic fricatives (ح خ س ش ص),
  whispered speech, fast dialectal speech with deep energy dips
  between syllables, and code-switching are all unmeasured. The
  fricative-only miss is a direct warning for word-initial س/ش/ح:
  pre-roll rescues the audio for the recogniser, but the core onset
  will be late.
- **All formats:** only 16 kHz float PCM frames. No decoding,
  resampling, echo cancellation, or AGC.
- **Realtime robustness:** synthetic speech here has shallow amplitude
  modulation and exact per-frame levels — far easier than a real mic
  in a reverberant room with TV/music, overlapping speakers, fan hum
  (measured false start), or low SNR (measured miss at 7 dB).
- **Small + big:** fits the small side well (O(1), ~336 B state,
  feature-level API at ~1.7 µs/frame); the same segment format can
  feed big Zero. No model download, nothing to grow.
- **Consent learning:** none implemented and no data leaves the
  device; per-user threshold adaptation would need explicit consent
  and is future work, not a claim.
- **Honest verdict:** a correct, fast, well-tested classical VAD core
  with the split-resume edge case handled — not yet a legendary
  realtime voice front end. Blockers, in order: (1) consented real
  recordings (Arabic + English, real mics/rooms) to measure against;
  (2) spectral features or a tiny learned model to fix fricative /
  hum / low-SNR failures; (3) candidate-start streaming event +
  adaptive endpointing for turn latency; (4) format/resample/echo
  front end.

## Files

- `zero_vad.py` — the detector (stdlib only)
- `synth.py` — deterministic synthetic audio + planted ground truth
- `test_zero_vad.py` — 18 unit tests
- `benchmark.py` — measurement suite → `results.json`
- `results.json` — last measured run
