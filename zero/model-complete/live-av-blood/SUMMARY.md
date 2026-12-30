# Zero speed slice D — live AV Blood port plan + prototype (2026-12-29)

Inspected `~/workspace/zero-live-av` and `~/workspace/zero-blood-live`.
Built a working Blood prototype, measured the Python bottleneck and the
Blood lane on synthetic streams. Full plan: `PLAN.md`. No hub upload
(parent does it), no push/merge/publishing/secrets/accounts/money.

## Headline findings (measured, synthetic, this machine)

- **Python bottleneck is the camera pixel loop, nothing else.**
  `perceptual_sig`: 64×64 = 585µs, 160×160 = 3,442µs, 320×320 =
  12,867µs (39% of a 33ms frame), 640×640 = 59,015µs (**177% of frame
  budget, 17fps max**). VAD scalar 0.25µs, PCM RMS energy 17.5µs,
  jitter ~0.38µs/packet, packetize ~1.6µs/packet — all negligible.
  Camera is ~96% of the current combined audio+video64 pair (609µs).
- **Prototype Blood lane works and matches Python exactly** on shadow
  streams: VAD 4,000/4,000 held-out frames, camera gate 121/121,
  jitter played/lost 1512/36 identical. Consent-off blocks audio/frame
  before any Blood contact.
- **Blood decisions are NOT faster than in-process Python** (IPC+JSON):
  request/response median 33–39µs, p95 72–75µs, ~21–24k events/s;
  pipelined 200–275k events/s; Python fallback ~3.7µs/event. Still
  ~500× inside the 20ms audio budget. The win is removing Python pixel
  loops/GIL from the capture thread + one stateful VAD/gate/jitter
  policy — the plan orders work that way (platform/GPU/Rust downsample
  to the 8×8 sig first, Blood decides on metadata only).

## Interface

Resident Blood JSON-Lines, Stdio only, metadata only (energy_milli,
8×8 sig, packet seq — never raw media/text/secrets):
`audio|frame|packet|interrupt|reset|ping|shutdown` →
`speaking/look/diff_milli/action(play|wait|skip_lost|late)/play_from/
play_to/lost_total/played_total`. Shell (`av_shell.py`) owns consent
(off by default, revoke resets state), capture, payloads, crypto,
validation, 50ms timeout, restart budget 5/60s, identical Python
fallback. Transport payloads/TLS/WebRTC stay in the shell/Rust audited
stack; Blood Windows experimental + iOS unproven ⇒ fallback is the
shipping path there until proven on Ansy's devices.

## Files (bytes, sha256)

- PLAN.md — 6,657 — f98b4b2f8cfbf89a003693b38139240c4530f77e75f6117c802853bb1ba73bba
- av_shell.py — 9,523 — b354faa99a03a0f1794bf7a4872b322fa9c9cd8247979404609a9685d017a783
- bench.py — 7,302 — 7772aad19e16a0a3c40beb75f3b7cc1a647c9a355ebb8d668df5ea52cfad456e
- bench_python.py — 2,656 — a757083ce2f11e3841efb8923f4025936a97d03550fe19e0dbe761388cc91d76
- bench.json — 1,224 — 8cc4ab0dc58b1e7a2de581470d1dc42669bbeabd850a746d9022ab1588ab7a39
- bench-python.json — 1,763 — 707c2243e3c12ec1b70d08dce2f8935b71c4fca8a3b5d7d58b0b99c29179d5a8
- blood/main.blood — 10,135 — d40aabfa38be3a69a22282d18bc160c33c0b9658076c93c2abb0049c14a31ac7
- blood/package.blood — 95 — 5a0cedb18f10a0de0eb47b2c7545f9ff642a4aa917739152e806458c8ef4b3b1
- blood/zero_blood_live_av — 238,488 — 9d24398f63dee157b856cf27e0465ec304379c4fcc22a6ad4f45fc021accecb8

Rebuild: pinned Blood 0.0.25 toolchain from blood-trial-2026-12-29,
`HOME=/tmp/zero-live-av-home BLOOD_DB=/tmp/zero-live-av-home/db blood
build --release -o zero_blood_live_av` in `blood/`; then
`python3 bench_python.py && python3 bench.py`.

## Limits

Synthetic only: no real mic/camera/ASR/TTS/WebRTC/network/crypto/
battery/thermal measured; sig/energy from shell stand-ins; one machine,
shared CPU, run-to-run variance reported as ranges. Blood pre-alpha
0.0.25 pinned; Windows experimental, iOS unproven. Next: platform
downsample + real mic/camera on Ansy Windows + iPhone 11, shadow vs
Python on real captures, fallback drill, battery measurement.
