# Jarvis: the free, local voice loop

Status: prototype, measured on one CPU, no network, no key, no paid API.
Owner's three requirements: continuous voice conversation with an immediate human
voice; hearing without a button (local wake word, end-of-speech detection); and the
assistant starting the conversation itself. Criterion: first reply under one second
in ordinary speech, a voice that does not sound like a robot, and interruption that
works.

## 1. The stack, and why each part

| Stage          | Choice                                                         | Licence                                                 | Size on disk       | Windows, no GPU       | Arabic                          |
| -------------- | -------------------------------------------------------------- | ------------------------------------------------------- | ------------------ | --------------------- | ------------------------------- |
| Voice activity | Silero VAD v5 (`silero_vad.onnx`)                              | MIT                                                     | 629 KB             | yes, ONNX Runtime CPU | language-free                   |
| Wake word      | phrase test on the transcript, no second model                 | MIT (Whisper)                                           | 0 MB extra         | yes                   | Egyptian, by near-miss match    |
| Speech to text | Whisper tiny int8 / base int8 via `sherpa-onnx-node`           | Apache-2.0 (sherpa-onnx), MIT (Whisper and its weights) | 40 MB / 75 MB int8 | yes                   | multilingual, dialects included |
| Reply          | Mute's existing free-provider rotation (unchanged)             | -                                                       | -                  | yes                   | yes                             |
| Voice out      | Mute's existing local Arabic voice (`src/providers/local-tts`) | Apache-2.0 model, MIT diacritizer                       | 43 MB              | yes, ONNX Runtime CPU | MSA, Egyptian input accepted    |

One speech model serves both the wake word and the conversation, so the wake word
costs no download and no extra process. Everything runs in-process: no child process
per utterance, so no model reload per utterance.

### What was rejected, and why

- **openWakeWord pretrained models.** The code is Apache-2.0, but the maintainer says
  the pre-trained models are trained on data that is non-commercial or of unknown
  licence (dscripka/openWakeWord, discussion #174, 13 Jun 2024). Not usable in a
  product. Also English only.
- **sherpa-onnx KWS (zipformer zh-en 3M, Apache-2.0, 4.4 MB int8, 160 ms or 320 ms
  latency).** Clean licence and cheap, but the vocabulary is Chinese and English
  tokens; there is no Arabic keyword model, so "يا ميوت" cannot be spelled into it.
  This is the right base if a custom wake model is trained later.
- **Vosk Arabic.** `vosk-model-ar-mgb2-0.4` is 318 MB (Apache-2.0, WER 16.4 on MGB-2)
  and the small Arabic model is Tunisian (158 MB). A whole extra recognizer, ~300 MB
  of memory, for one phrase. Not worth it while whisper is already loaded.
- **Any paid voice API.** Out by the owner's rule.

## 2. How the loop runs

Microphone → 32 ms frames → Silero VAD → the turn opens on speech, closes after
`endSilenceMs` of silence. Speech to text starts early: after `speculativeSilenceMs`
of silence, the audio so far is transcribed; if the person speaks again the early
transcript is thrown away. The turn's transcript is then checked for the wake word,
the reply is generated, and the first sentence is spoken while the rest is still
being made. Speaking during a reply aborts it (`AbortController`), which is the
barge-in path.

Two settings decide everything:

- `endSilenceMs`: 300 ms cuts a sentence at a comma. Measured below, 500 ms holds a
  normal question together and still leaves room under the one-second budget.
- `speculativeSilenceMs`: 120 ms is enough for speech to text to finish inside a
  500 ms silence window on the hardware measured here.

## 3. Measured numbers

Machine: 1 vCPU container, 1.9 GB RAM, no GPU, ONNX Runtime CPU (the native
`onnxruntime-node` build, which is what `onnxRuntime()` returns when it is installed),
1 thread per model. These are a slow-hardware floor, not the owner's laptop. Audio:
sentences spoken by Mute's own Arabic voice (synthetic), 2.9–3.7 s each, fed as a
microphone stream. The raw JSON for every row is in `evidence/`.

| Measurement                   | tiny int8                              | base int8   |
| ----------------------------- | -------------------------------------- | ----------- |
| Model load, once at startup   | 0.94–1.04 s                            | 1.40–1.82 s |
| Speech to text, 3 s utterance | 0.45–0.54 s                            | 0.85–1.14 s |
| Voice out, first chunk        | 19–24 ms                               | 19–24 ms    |
| Voice out, whole 3 s sentence | 60–96 ms                               | 60–96 ms    |
| VAD, per 32 ms frame          | 0.3 ms (~0.9 % of one core, always on) | 0.3 ms      |
| Whole process RSS             | 457–470 MB                             | 568–571 MB  |

First sound after the person stops speaking:

| Path                                       | tiny        | base        |
| ------------------------------------------ | ----------- | ----------- |
| Today (700 ms gate, process per utterance) | 2.15–2.36 s | 2.85–3.52 s |
| Prototype, 500 ms window, early transcript | 0.57–0.83 s | 0.93–1.11 s |
| Prototype, 700 ms window, early transcript | 0.72 s      | 0.81–1.01 s |

"Today" includes the measured process spawn (30 ms) and one model load per
utterance, which is what `src/providers/local-voice/index.ts` pays now: it spawns
whisper.cpp for every chunk. The prototype removes the spawn and the reload, then
hides the remaining transcription behind the silence window.

Provenance of the raw files, stated because it matters: the four `bench-*.json` files were
produced **before** the second wake-word fix, so their `wakeCorrect` column still reads `false`
for the trap clip, which is the old behaviour. The `wake-*.json` files are the run after that
fix, and they are the ones that read 5/5. The fix touched the matcher only, so the timings in the
bench files are the same code path as today's.

Wake word, 5 synthetic clips, tiny and base both 5/5 correct after two fixes:
whisper writes "يميوت" as one token, so the matcher splits a leading "يا"/"ي" and
compares the rest; and the merged form only counts at the start of an utterance,
because "يموت" ("he dies") is a normal word. Before the second fix the clip
"الفيلم ده يموت من الضحك" woke the assistant.

## 4. What is still bad

- **The reply stage is not in these numbers.** It is a stub returning a fixed
  sentence in 0 ms. With a real first token at 300 ms, the 500 ms path lands at
  0.87–1.13 s: under a second only when the model answers fast. A pre-rendered
  acknowledgment ("أيوه؟") played at the end of the turn would make the first sound
  immediate regardless of the model, and that is a product decision, not a code one.
- **Synthetic audio only.** No real microphone, no room noise, no overlap, no
  telephone-band input. The VAD and the wake matcher have not met a real human yet.
- **False positives not measured.** Five clips is not a corpus. A wake word needs a
  few hundred negatives before it is called safe.
- **Windows not tested.** The same ONNX Runtime and sherpa-onnx builds exist for
  Windows x64, but nothing here was run on it.
- **Transcription quality.** tiny mis-hears Egyptian dialect ("رايح" → "ريح",
  "ملف" → "ملاف") though the meaning survives; base is clearly better and twice as
  slow. The wake matcher was built to tolerate that, the reply model will have to as
  well.
- **Memory.** 460–570 MB for the loop with the voice engine loaded. Not light.
- **English.** Mute's Arabic voice produced an empty file for an English sentence:
  the phoneme inventory is Arabic. A bilingual assistant needs an English voice
  (Piper `en_US` is the same engine family) before it can answer in English.
- **Speech to text blocks the event loop** for its 450–1000 ms because
  `sherpa-onnx-node` is synchronous. During the silence window that is harmless;
  during speech it would delay barge-in. The shipped version should run the decoder
  in a worker thread.

## 5. What the shipped version needs

1. `sherpa-onnx-node` as a dependency (Apache-2.0, prebuilt Windows/Linux/macOS).
2. A microphone adapter: 16 kHz mono frames from the desktop client and the web
   client (both already record audio), feeding `runLoop`.
3. The decoder in a worker thread; the loop stays on the main thread.
4. Reuse `src/shared/voice-turn.ts` for the floor state machine instead of the
   prototype's inline flags.
5. The reply path wired to the existing provider rotation, with the first clause
   streamed to the voice as soon as it exists.
6. A negative corpus for the wake word, and a decision on a trained custom wake
   model (sherpa-onnx KWS architecture, trained on synthetic "يا ميوت" from Mute's
   own voice) if the transcript test proves too costly or too loose.

## 6. Files

- `src/providers/local-voice/jarvis/silero.ts` Silero VAD wrapper, 512-sample frames.
- `src/providers/local-voice/jarvis/stt.ts` Whisper in-process, model loaded once.
- `src/providers/local-voice/jarvis/wake.ts` Arabic normalisation and wake match.
- `src/providers/local-voice/jarvis/tts.ts` Mute's local voice, first chunk timed.
- `src/providers/local-voice/jarvis/loop.ts` the turn loop and its timings.
- `src/providers/local-voice/jarvis/bench.ts` the measurement run used above.
- `src/providers/local-voice/jarvis/wav.ts` WAV read/write and resampling.
- `tests/jarvis-voice.test.ts` the matcher, the WAV round trip and the frame size, without
  a model: the two wake-word rules above and the frame clock are held by tests, so a later
  change cannot quietly undo them.
