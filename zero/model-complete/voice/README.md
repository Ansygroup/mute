# Zero voice — local ears and mouth for Mute

Original sidecar glue (`zero_voice.py`, `bench_voice.py`) plus the Rust
bridge (`source/src/engine/voice.rs`). Speech stays on this machine:
no audio or text is uploaded anywhere. After the one-time whisper
model download, every run is offline.

## Engines (free, separate local process)

| Part | Engine | Model / voice | Licence note |
|---|---|---|---|
| STT | faster-whisper 1.2.1 (CTranslate2, int8 CPU) | `base` by default (~145 MB), `MUTE_VOICE_WHISPER_MODEL=small` for better Arabic at more CPU/RAM | MIT code; Whisper weights MIT |
| TTS | piper-tts 1.9.2 (GPL-3.0-or-later, run as a separate process, never linked into Mute) | `ar_JO-clartts-medium` (Arabic), `en_US-joe-medium` (English) | ClArTTS voice CC BY 4.0 (attribute ClArTTS); joe voice CC0. See `models/*.MODEL_CARD` |

Audio decoding for STT uses the system `ffmpeg` (wav/ogg/webm/mp3 →
16 kHz mono), so browser-mic recordings work as-is.

## Install (once)

```sh
cd voice
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
# voices: put the two .onnx + .onnx.json files in models/
# whisper model downloads on first transcribe, then offline
```

`huggingface-hub` is pinned `<1.0`: 2.x broke faster-whisper's model
download (`metadata_errors` error) on this machine, measured 2026-12-28.

## Use

```sh
voice/.venv/bin/python voice/zero_voice.py status
voice/.venv/bin/python voice/zero_voice.py speak --text "مرحباً، أنا زيرو" --out voice/out/a.wav
voice/.venv/bin/python voice/zero_voice.py transcribe --in recording.ogg --lang ar
voice/.venv/bin/python voice/bench_voice.py --model base   # measured numbers
```

In Mute: Zero screen → Voice. Endpoints (loopback only):
`GET /api/voice/status`, `POST /api/voice/speak` {text, lang} → WAV,
`POST /api/voice/transcribe?lang=ar&ext=webm` (raw audio body) → JSON.
A transcript is only shown; sending it to Mute goes through the same
Zero danger gate as typed text. Voice alone never executes anything.

## Measured 2026-12-28 (this shared-CPU VM, 4 cores, offline)

`bench-base-beam5.json`, faster-whisper `base` int8, beam 5, warm
(model loaded once), 4 known-text Arabic samples (piper-voiced,
MSA + Egyptian/Gulf-style lines, 19.90 s total): WER 0.439,
CER 0.136 after Arabic normalisation; transcribe 4.70–12.41 s per
clip (RTF 1.04–1.74, slower than realtime here); model load 7.0 s.
TTS warm: Arabic 101 chars → 9.66 s audio, synth median 3.41 s
(RTF 0.35); English 115 chars → 7.27 s, median 3.00 s (RTF 0.41).
Cold through the Mute endpoints (per-call sidecar): speak Arabic
4.28 s audio in 4.47 s wall; transcribing that WAV back took
7.18 s wall (load 3.17 s + transcribe 3.68 s, RTF 0.86) and heard
«محبا أنا زير أسمعك وأتكلم معك محلياً» for «مرحباً، أنا زيرو.
أسمعك وأتكلم معك محلياً.» — meaning kept, 2 of 6 words wrong.
`bench_voice.py` is offline-only now (`local_files_only`, refuses
an undownloaded model instead of fetching it).

## Honest limits

- Per-call sidecar: each speak/transcribe pays Python + model load
  (seconds on this VM). A resident sidecar is the next step if Ansy
  wants push-to-talk speed; wake word and barge-in are not built yet.
- `base` Arabic accuracy is rough (WER 0.439 above; dialect lines
  worst). `small` should be better and slower but is NOT downloaded
  here (an incomplete ~256 MB partial sits in `models/whisper/`,
  no `model.bin`), so no small numbers are claimed; numbers in
  `bench-*.json` are from this shared-CPU VM, not a quiet laptop.
- Accuracy samples are piper-voiced known text, not a human
  recording with ground truth; a real human Arabic note still needs
  a labelled test before any human-speech WER is claimed.
- Arabic voice is MSA/Jordanian reading style; dialect text is read
  with MSA pronunciation. English voice does not read Arabic.
- Windows: sidecar paths handle `.venv/Scripts/python.exe`, but the
  venv/voices must be installed on that machine; not tested there.
