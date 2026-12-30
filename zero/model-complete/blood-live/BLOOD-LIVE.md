# Zero Blood live transport trial — 2026-12-29

Ansy order: use Blood for live transport too, isolated trial first.

## Measured synthetic (20 runs)
- Packetize audio (500 frames) + video (150 frames): 1,550 packets/run.
- 2% loss, 5% reorder injected.
- Played median 1,518 packets; lost declared median 30.5; interrupt OK 20/20.
- Throughput median 2,409,082 packets/sec local synthetic (not network).

## Design
Mic/camera (platform, consent) -> VAD/frame gate -> Blood packet contract
(seq, kind, ts, keyframe) -> jitter buffer (depth 5, gap declared lost)
-> Blood decision -> partials/interrupt. Swap transport layer when Blood
WebRTC matures/audited; interface stays.

## Hard limits
- Secrets/accounts/payment NEVER through unaudited Blood crypto/TLS.
- No network/mic/camera/ASR/TTS/WebRTC/battery measured yet.
- Blood pre-alpha, Windows experimental; fallback stays.
- Next: real device mic/camera, Windows Blood build, latency under load.
