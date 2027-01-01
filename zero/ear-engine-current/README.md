# Zero ear engine — original contract layer

Original code, no copied/installed external engine. Blood routes the ear
frame (speak/silence/act), Rust guard (`ear_guard.rs`) owns confirm/deny.
ASR weights plug behind `Ear.transcribe()` later; none bundled, none claimed,
and no external model is called Zero.

## What it does
- VAD gate: energy + zero-crossing, hysteresis, 100ms confirm, 300ms hangover.
- Dialect normalization: dictionary lookup before letter folding (fixes ابغى),
  Moroccan بغيت and Gulf/Egyptian/Levantine forms included.
- Addressed vs people speech: wake name (any case) + vocative/imperative,
  mention-not-address ("امبارح كلمت ميوت") stays silent.
- Streaming partials lock word by word; wake decided early.

## Measured (local run, `measure.py`)
- Dialect normalization 24/24 (was 10/12), addressed detection 24/24 (was 7/10).
- VAD on 4 published Arabic/English TTS clips: speech detected in all,
  ~405-441x realtime; silence and synthetic white noise controls = 0 segments.
  Segments are fragmented (5-14 per clip) — merging is next tuning.
- Ear text latency p50 0.0705ms, p95 0.094ms.
- ASR/WER not measured: no weights bundled. Human dialect speech, iPhone 11,
  Windows and battery remain unproven until a licensed engine is plugged in
  and measured on Ansy's devices.
