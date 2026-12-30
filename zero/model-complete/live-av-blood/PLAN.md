# Zero live AV — Blood port plan (slice D, 2026-12-29)

Ansy: faster, use Blood. Inspected `~/workspace/zero-live-av` (VAD/camera/
dictation shell, held-out acc 0.9585 @0.02, 3,328 events/s) and
`~/workspace/zero-blood-live` (packet/jitter shell, 2.41M pkt/s synthetic).
Prototype built and measured here; plan below is ordered by measured cost.

## Measured Python bottleneck (synthetic, this machine, bench-python.json)

| op | µs/op | vs budget |
|---|---|---|
| VAD scalar energy | 0.25 | negligible (20,000µs audio frame) |
| PCM RMS energy, 320 samples, Python loop (NOT in current code) | 17.5 | 0.09% of audio frame |
| perceptual_sig 64×64→8×8 | 585 | 1.8% of 33ms video frame |
| perceptual_sig 160×160 | 3,442 | 10% |
| perceptual_sig 320×320 | 12,867 | 39% |
| perceptual_sig 640×640 | 59,015 | **177% — 17 fps max, budget blown** |
| packetize (per packet) | ~1.6 | negligible |
| jitter push (per packet) | ~0.38 | negligible |
| dictation 50 words, join per partial | 21.9 total | fine; O(words²) total, cap words |
| combined audio+video64 pair | 609 | camera = ~96% of it |

**The bottleneck is one thing: Python pixel loops in `perceptual_sig`,
scaling with capture resolution.** VAD/jitter/packetize decisions are
already free. Any port that moves decisions but leaves Python touching
every pixel gains nothing; any port that stops Python touching pixels
wins ~100× on the camera path regardless of language.

## Prototype interface (built, compiled, measured)

`blood/main.blood` (Blood 0.0.25 pinned, resident JSON-Lines, Stdio only,
238,488 B binary) + `av_shell.py` (consent gate, supervisor, identical
Python fallback). **Blood sees metadata only** — never raw audio/video/
text, never secrets/accounts/payment:

```
in : {"v":1,"id":"x","kind":"audio|frame|packet|interrupt|reset|ping|shutdown",
      "energy_milli":0,"sig":[64 ints 0..255],"seq":0}
out: {"v":1,"id":"x","n":1,"kind":"audio","speaking":1,"look":0,
      "diff_milli":0,"action":"none|play|wait|skip_lost|late",
      "play_from":-1,"play_to":-1,"lost_total":0,"played_total":0,
      "engine":"blood-live-av"}
```

Fixed-point milli-integers throughout (thresh 20 = 0.02, hangover 2,
min_change 20, jitter depth 5 — same policy as Python). Shell owns
capture, consent, payloads, ASR/TTS, sockets, all crypto, interrupt
semantics; Blood's `speaking`/`look` are advice the shell can veto.

Measured (bench.json, synthetic): shadow agreement with current Python —
VAD 4,000/4,000 held-out frames, camera 121/121, jitter played/lost
1512/36 identical. Speed, honestly (2 runs): Blood request/response
median 33–39µs, p95 72–75µs, ~21–24k events/s; pipelined 200–275k
events/s; in-process Python fallback ~3.7µs/event, ~262–272k events/s.
**IPC+JSON makes Blood ~9× slower per decision than in-process
Python** — and still ~500× inside the 20ms audio budget. The Blood lane is not a decision-speed
win; it is a *removing-Python-from-the-capture-thread* win (no GIL
jitter, no pixel loops, one stateful policy for VAD+gate+jitter+
interrupt), bought at ~35µs. Do not sell it as faster decisions.

## Port plan, in order

1. **Kill the pixel loop first (the actual speed work).** Platform
   capture gives a thumbnail / GPU or native scaler produces 64×64 luma
   or the 8×8 sig directly (AVFoundation/Android CameraX/Windows MF all
   can); shell sends only the 64-int sig to Blood. Never send a full
   frame to Blood: 640×640 as JSON is >1MB and exceeds the 65,536 B
   line bound by design. If a platform has no scaler, a small Rust
   box-downsample in the shell does it (measure; expect <100µs at
   640×640) — Blood still owns the gate decision. Target: camera gate
   total <1ms/frame at any capture resolution (vs 59ms Python @640).
2. **Audio energy in the shell/platform** (17µs Python, less native);
   send `energy_milli`. No binary PCM framing into Blood — unneeded at
   50 events/s, and JSON-lines keeps the resident contract identical to
   zero-blood-resident. Revisit only if a future Blood FFI/library lane
   is proven in-process (guide lists ffi/@export; unproven here, not a
   dependency of this plan).
3. **Transport stays shell/Rust + audited stack.** Packetize/jitter
   payload handling and all TLS/WebRTC/crypto in the shell; Blood gets
   seq numbers and returns play/wait/skip_lost/late. Jitter in Python
   was 0.38µs/packet, so this is for unified policy/interrupt state,
   not speed — if integration cost bites, jitter can stay in the shell
   behind the same interface with zero measured loss.
4. **Async apply, coalesce per tick.** Capture thread never blocks on a
   reply: send events pipelined (200k+/s ceiling vs ~100 events/s real
   load), apply speaking/look to the next frame. Sync request/response
   (~35µs median) is also acceptable; pick async for jitter immunity.
5. **Platforms:** Blood Windows is experimental in 0.x and iOS is
   unproven (trial report). Ship the identical-semantics fallback as
   the path there until a Windows/iPhone Blood build is proven on
   Ansy's devices; interface and shadow tests stay the same, so the
   swap is invisible. Ship the ~238KB binary only, never the toolchain.

## Safety gates (non-negotiable, enforced in av_shell.py prototype)

- Consent OFF by default per modality; shell refuses audio/frame events
  before any Blood contact; revoke ⇒ reset drops VAD/sig state. Blood
  cannot open mic/camera; `look=1` with consent off captures nothing.
- Metadata only into Blood (energy, 8×8 sig, seq). No raw media, no
  transcript text, no secrets/accounts/payment/publishing — ever, and
  no unaudited Blood crypto/TLS anywhere in the path.
- Shell validates every reply (id/kind/action/flags/ranges), 50ms
  timeout, restart budget 5/60s, empty env + pipes only for the
  resident, identical Python fallback on any failure (never silence).
- Private screens / privacy veto and battery budget live in the shell
  above Blood; Blood advice can be vetoed, never the reverse.
- Pinned Blood 0.0.25; upgrade only via rewrite + shadow tests + diff
  review. Fallback drill (kill binary mid-stream) is a release test.

## Acceptance criteria for the real port

Shadow agreement ≥99.9% vs Python on held-out synthetic + real mic/
camera captures (Ansy Windows + iPhone 11); camera gate <1ms/frame at
640×640 capture; audio decision p95 <1ms end-to-end; silence cost no
worse than thresh-0.02 baseline (0.067 activations/s synthetic);
consent-off = zero capture proven; fallback drill passes; battery/
thermal measured on device before hot-path reliance. No ASR/TTS/
WebRTC/network/battery is measured yet — all still to prove.
