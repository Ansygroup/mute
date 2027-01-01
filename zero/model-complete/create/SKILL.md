# Zero Create — procedural audio / image / motion (piece 7/7)

Original, stdlib-only, synthetic. No copied code, assets, or text.

## Plug-in point: Zero Media
Register as a local skill under the Zero Media specialist derivative.
Zero (the one visible model) routes here only for deterministic,
instant, offline media: sound cues, typographic posters/cards,
geometry diagrams, short loop animations, frame sequences.
Anything needing a generative model — photoreal images, real speech/TTS,
singing, video generation, likeness — routes OUT to a real model/tool
and must be labelled as such. This skill never impersonates those.

## Interface (zero_create.py)
- `synth_wav(path)` -> WAV voice-LIKE tone sequence + label dict.
  Always ship `zero_cue.label.txt`: NOT speech, no words.
- `render_poster(path, title, subtitle, w, h)` -> PNG typography/geometry,
  no people. Pixel bitmap font (A-Z 0-9 - . : /), uppercase only.
- `render_frames(dir, frames=12)` -> PNG frame sequence.
- `write_gif(path, frames=12)` -> looping GIF89a, own LZW encoder.
- MP3: `status = not_encoded`. Stdlib has no MP3 encoder; never rename
  WAV bytes to .mp3. Route to a real encoder outside this skill.
- Validators: `check_wav`, `check_png` (signature+CRC+IDAT decode),
  `check_gif` (block walk, frame count, trailer at EOF).
- `build(root)` -> writes outputs + manifest.json with per-output
  seconds, checks denominator, bytes and sha256 per file.

## Honesty labels (mandatory in Zero UI)
- Audio: "tone cue — not speech"
- Image: "procedural typography/geometry — not a photo"
- Motion: "procedural loop / frame sequence — not generated video"
- MP3: "not encoded here" until a real encoder produced it

## Limits
- No speech, no singing, no words in audio; one mono 22.05 kHz cue.
- No photoreal, no people, no faces, no scene understanding in images;
  uppercase bitmap type only, no shaping/RTL/Arabic glyphs yet.
- Motion is simple geometry on a fixed palette; no physics, no camera,
  no video container (MP4/WebM need an external encoder).
- Deterministic templates: same input -> same bytes. Variety comes from
  parameters (title, palette, tempo, geometry), not from a model.
