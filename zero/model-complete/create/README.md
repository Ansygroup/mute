# Zero Create 7/7 — measured

Run: `python3 zero_create.py` (stdlib only, synthetic, offline).
Outputs land in `outputs/` with `manifest.json` (timings, checks, sha256).

## What it is
- `zero_cue.wav` — 2.93 s voice-like tone sequence (harmonics + vibrato +
  syllable envelopes). Labelled NOT speech; it contains no words.
- `zero_media.png` — 960x540 typography/geometry poster, no people.
- `zero_motion.gif` — 320x180, 12-frame looping GIF89a (own LZW encoder).
- `motion/frame_000..011.png` — 480x270 frame sequence.
- `mp3_status.txt` — MP3 NOT encoded (no stdlib encoder); no fake .mp3.

## Critique vs the legendary generation bar
Strengths: instant, free, offline, deterministic, tiny files, every format
machine-validated, honesty labels built in. That is the right floor for
Zero Media cues/cards/loops — things a generative model is overkill for.
Gap to legendary: this is NOT a generative model. No photoreal image,
no real voice or speech, no generated video, no prompt understanding,
no Arabic type, template-bound variety. Calling any of it "AI-generated
media" would be false. Legendary = this fast procedural floor PLUS a
real generative path behind the same Zero Media door, with the label
always saying which one produced the output. Until that path exists and
is measured, Zero Media creation quality = procedural only.
