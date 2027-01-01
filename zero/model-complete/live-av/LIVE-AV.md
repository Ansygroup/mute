# Zero Live Dictation / Camera / Video — v3 2026-12-29

Instinct critique v2 applied: headline is held-out, threshold sweep and
silence cost reported. Original skill, synthetic only.

## Headline (held-out seed 99, thresh 0.02)
Accuracy 0.9585, false-accept 7.04% (155), false-reject 0.61% (11),
1,399/4,000 frames near threshold. Tuning seed 20261229 (0.9613) is
secondary and not the headline. Old 83/83 withdrawn as tautological.

## Threshold sweep (held-out seed 99)
| thresh | accuracy | false-accept | false-reject |
|---|---|---|---|
| 0.01 | 0.6310 | 67.01% | 0.06% |
| 0.015 | 0.8890 | 19.95% | 0.28% |
| 0.02 | 0.9585 | 7.04% | 0.61% |
| 0.025 | 0.9635 | 5.54% | 1.33% |
| 0.03 | 0.9643 | 4.63% | 2.28% |
| 0.04 | 0.9425 | 3.50% | 8.50% |
| 0.05 | 0.8695 | 2.36% | 26.13% |
| 0.06 | 0.7235 | 1.04% | 60.20% |
Best held-out accuracy at 0.03; default stays 0.02 until real mic data
(sweep is one synthetic seed, not a tuning licence).

## Silence cost (60s noise only, 50fps, held-out)
- thresh 0.01: 269 activations, 4.483/sec, active 61.07% — unusable.
- thresh 0.02: 4 activations, 0.067/sec, active 0.40%.
- thresh 0.03 / 0.04: 0 activations, 0/sec, active 0%.
Wake cost is threshold-dominated; real room noise will differ.

## Camera / dictation
Perceptual gate 8x8 block-mean diff, no SHA: sensor noise 1 look/100,
scene change diff 0.363 looked, gradual fade 10/20. Dictation partial
shell 4 partials, interrupt preserves final. No ASR.
Throughput 3,328 events/sec Python 64x64 frames.
zero_live_av.py 7,332 bytes sha256 fa54a22f.

## Limits
Synthetic author distributions, one held-out seed. No real
mic/camera/ASR/TTS/WebRTC/battery. Secrets/accounts/payment never
through unaudited Blood crypto. Next: real mic/camera Ansy Windows+iPhone.
