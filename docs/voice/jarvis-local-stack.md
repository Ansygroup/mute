# Jarvis: the free, local voice loop

Status: prototype, measured on one CPU, no network, no key, no paid API.
Owner's three requirements: continuous voice conversation with an immediate human
voice; hearing without a button (local wake word, end-of-speech detection); and the
assistant starting the conversation itself. Criterion: first reply under one second
in ordinary speech, a voice that does not sound like a robot, and interruption that
works.

## 1. The stack, and why each part

| Stage          | Choice                                                         | Licence                                                 | Size on disk                    | Windows, no GPU       | Arabic                          |
| -------------- | -------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------- | --------------------- | ------------------------------- |
| Voice activity | Silero VAD v5 (`silero_vad.onnx`)                              | MIT                                                     | 629 KB                          | yes, ONNX Runtime CPU | language-free                   |
| Wake word      | phrase test on the transcript, no second model                 | MIT (Whisper)                                           | 0 MB extra                      | yes                   | Egyptian, by near-miss match    |
| Speech to text | Whisper tiny int8 / base int8 via `sherpa-onnx-node`           | Apache-2.0 (sherpa-onnx), MIT (Whisper and its weights) | 99 MB tiny, measured (see note) | yes                   | multilingual, dialects included |
| Reply          | Mute's existing free-provider rotation (unchanged)             | -                                                       | -                               | yes                   | yes                             |
| Voice out      | Mute's existing local Arabic voice (`src/providers/local-tts`) | Apache-2.0 model, MIT diacritizer                       | 43 MB                           | yes, ONNX Runtime CPU | MSA, Egyptian input accepted    |

**The tiny int8 download is 99 MB, not 40 MB, and the name is wrong.** Measured on
1 January 2027 from the files the loop actually loads: `tiny-encoder.int8.onnx` is
12.9 MB, `tiny-tokens.txt` is 0.8 MB, and `tiny-decoder.int8.onnx` is **89.9 MB** -
a size that no int8 quantisation of that decoder produces, so the file is not
quantised despite its name. The 40 MB figure was carried from the upstream model
card and never checked against the download. `base` has not been measured; it is
left unstated rather than estimated. The same measurement is what replaced this
recogniser: on a 12.03 s Arabic clip it returned 17 of 21 words wrong, including
words that are not Arabic, where BloodASR returned the sentence.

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

## 7. Round 2: the decoder off the main thread, the reply in the chain, the wake word on real speech

### 7.1 The decoder in a worker

`sherpa-onnx-node` is synchronous, so a decode blocks whichever thread calls it.
The loop now runs the decoder in a worker thread (`stt-worker.mjs`), one recogniser,
one request at a time, and `stt-worker-client.ts` gives it the same `transcribe`
promise the in-process decoder had. `loop.ts` takes any `Transcriber`, so the two are
interchangeable.

Same clip, tiny int8, 500 ms window, 1 vCPU:

|                                             | in-process decoder | worker decoder |
| ------------------------------------------- | ------------------ | -------------- |
| longest main-thread stall (10 ms heartbeat) | 162 ms             | 54 ms          |
| first audio, same clip                      | 761 ms             | 1018 ms        |

The worker fixes the stall and costs latency: the audio is copied, the worker is
scheduled, and the decode comes back later. On this machine that is 250 ms; the
stall it removes is 162 ms. On a laptop both numbers shrink, but the trade is the
same shape. The worker is still the right default, because the stall is what breaks
barge-in and the copy only costs a little time.

### 7.2 The reply in the chain

The reply is now clauses, not one string: `reply.ts` takes the runtime's streaming
`reply(text, ..., partial)` calls, keeps only the new text, cuts a clause as soon as
it is complete and speaks it. Same clip, same window:

| provider                                 | first clause | first audio         |
| ---------------------------------------- | ------------ | ------------------- |
| whole message, 300 ms                    | 300 ms       | 1064 ms             |
| whole message, 1200 ms                   | 1200 ms      | 1933 ms             |
| streamed, 250 ms first token, 30 chars/s | 451 ms       | 1179 ms (3 clauses) |

Streaming beats a slow provider by 750 ms and loses to a fast one by 150 ms, because
the first clause has to be written before it can be spoken. With a provider that
answers in 300 ms the whole-message path is fine; with the free providers Mute
actually uses, streaming is the only path that stays near a second.

### 7.3 The wake word against normal speech and noise

14 clips through the decoder, tiny int8: 10 ordinary sentences, 2 wake phrases, 3
seconds of white noise, and babble made by mixing two sentences. 0 false positives,
0 misses. Babble through the whole loop opened one turn and did not wake. The
sentences included "الفيلم ده يموت من الضحك", which fired the assistant before the
merged-form rule was limited to the start of an utterance.

Fourteen synthetic clips are not a corpus. A wake word is safe when it has met a few
hundred negatives of real speech, from this room and from his phone.

### 7.4 What English costs

Measured, not estimated:

- The Arabic voice, given an English sentence, writes 44 bytes: a WAV header and no
  audio. Given a mixed sentence it speaks the Arabic and drops the English word
  (140 KB of Arabic alone, 92 KB for the mixed sentence). The owner hears a sentence
  with a hole in it, which is worse than hearing a second voice.
- A second voice: piper `en_US-lessac-medium` is 78 MB on disk (63 MB model plus the
  espeak data). Through the piper binary Mute already supports, one clause costs
  477-586 ms wall on this machine (process spawn, model load, synthesis); a
  persistent process with `--output_raw` would pay the load once.
- In-process, `sherpa-onnx-node` 2.0.4 refuses a piper voice without an external
  phonemizer ("phoneme_codepoints is empty"), so the in-process English path needs
  `piper_phonemize` or a lexicon, not just a model file.

So the real cost of English in the same sentence is: a second voice model (~78 MB), a
phonemizer or the piper process, per-clause language routing by script, and a voice
that changes mid-sentence. The cheap version is to speak English clauses with the
English voice and Arabic clauses with the Arabic one, and accept the switch.

### 7.5 Windows

`sherpa-onnx-node` 2.0.4 ships `sherpa-onnx-win-x64` and `sherpa-onnx-win-arm64` as
optional platform packages, so the decoder has a Windows build. Nothing in this
document was run on Windows: no microphone, no WASAPI capture, no timing. The
measurement to run there is the same `bench2.ts` with `JARVIS_BENCH_ROOT` set.

## 8. Round 3: Latin words inside an Arabic sentence

Decision taken: no second voice for now. A Latin word is rewritten in Arabic letters
before it reaches the voice (`transliterate.ts`), so the one Arabic model says it
instead of dropping it. Cost measured at 0.003 ms per sentence for the rewrite; no
model, no download, no extra memory.

Seven sentences of the kind he actually says, before and after, transcribed back with
the base model to hear what came out:

| sentence                                       | before                                           | after                                                  |
| ---------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------ |
| ابعت الPDF على WhatsApp قبل ما أنام            | 2.17 s, both words gone ("اباة العلاقب لم أنام") | 3.18 s, heard "ابعت البدف على وطساب قبل ما أنام"       |
| احجز في عيادة Smile Care بكرة الصبح            | 2.58 s, name gone ("أحجز في عيادة بكورة السب")   | 3.53 s, heard "عيادة سمائل كيرن"                       |
| افتح Google واكتب في الSearch عن أسعار التقويم | 2.74 s, both gone                                | 3.57 s, heard "بوجل … السيرش"                          |
| الاجتماع على Zoom الساعة عشرة                  | 2.41 s, gone                                     | 2.74 s, heard "زوم"                                    |
| حمّل الWord وحوّله Excel                         | 1.56 s, gone ("حمل الوحوله")                     | 2.27 s, heard "الورد" and "قصل" (Excel came out wrong) |
| رن عليّ على iPhone مش على التليفون الأرضي       | 2.93 s, gone                                     | 3.31 s, heard "يفون"                                   |
| عيادة Dental Plus عندها عرض على التنظيف        | 2.68 s, name gone                                | 3.65 s, heard "دنتالي بلس"                             |

What this shows: every word that used to be silence is now spoken, and six of the
seven come back recognisable when the audio is transcribed again. "Excel" did not
(heard as "قصل"), and "PDF" came back as "البدف": close, not exact.

What this does not show: whether it sounds good. There is no listening test here, only
a round trip through a speech recogniser on a synthetic voice. The honest next step is
ten seconds of his own ear on three clips.

## 9. Round 4: real human speech

Three LibriSpeech clips (16 kHz, one human reader) instead of Mute's own voice. This is
the first time the VAD and the wake word met a person.

| clip | length | WER, tiny (en) | speech the VAD kept | tail it lost | turns | woke | transcript ready |
| ---- | ------ | -------------- | ------------------- | ------------ | ----- | ---- | ---------------- |
| 0    | 5.9 s  | 6 %            | 5.38 s              | 0.48 s       | 1     | no   | 759 ms           |
| 1    | 4.8 s  | 20 %           | 4.38 s              | 0.43 s       | 1     | no   | 689 ms           |
| 2    | 12.5 s | 13 %           | 6.88 s              | 5.61 s       | 2     | no   | 872 ms           |

What the numbers say:

- Accuracy on a real voice is fine: 6-20 % word error with tiny in English, and the
  transcripts are readable. The 20 % is one clipped surname.
- The 500 ms endpoint breaks long sentences. Clip 2 is 12.5 s with a breath in the
  middle; the VAD closed the turn at 6.9 s and the rest became a second turn. The owner
  would hear the assistant answer half a sentence. This is the real-input defect, and it
  did not show up on synthetic clips because Mute's voice does not breathe like a reader.
- No false wake on human speech: three clips of ordinary speech, zero wakes.

Wake word on a different voice (piper en_US, a second speaker): "Hey Mute, what is the
weather like today?" fires with distance 0; "I think the mute button is broken on this
remote" does not fire, because the name is not called.

### The fix the endpoint needs

The silence window cannot be one number. The turn should close on silence only when the
transcript so far looks finished; otherwise it waits, up to a cap. The cheap version is
to scale the window with the length of the turn (a 12 s turn gets 800 ms of silence, a
2 s one gets 400 ms); the correct version reads the partial transcript for a dangling
conjunction or an unfinished clause. Both need a corpus to tune; neither is guessed at
here.

### What is still not tested

Arabic human speech. FLEURS (Egyptian Arabic) is gated behind the datasets server's scan
limit and Common Voice is gated behind an account, so the Arabic numbers in sections 3
and 8 are still synthetic. The next real test needs one recording of the owner saying
five sentences, or a downloadable Arabic corpus with per-clip URLs.

## 10. Round 5: the breath

The endpoint is no longer one number. `loop.ts` now:

- ramps the silence window with the turn: 400 ms for a short request, 800 ms for a long
  one (linear between 3 s and 12 s of speech);
- before closing a turn, reads the transcript so far and, if it stops on a word that
  cannot end a sentence ("and", "اللي", "في", ...), waits another 400 ms, up to 1.6 s.

Measured, tiny int8, worker decoder, 1 vCPU:

|                                | before (500 ms flat)         | after (400/800)     |
| ------------------------------ | ---------------------------- | ------------------- |
| first audio, short request     | 1018 ms                      | 664 ms              |
| clip 0, 5.9 s human            | 1 turn, transcript at 759 ms | 1 turn, 506 ms      |
| clip 1, 4.8 s human            | 1 turn, 689 ms               | 1 turn, 460 ms      |
| clip 2, 12.5 s human           | 2 turns, 5.6 s lost          | 2 turns, 5.5 s lost |
| wake false positives, 14 clips | 0                            | 0                   |

The fix works for short requests and does not yet fix clip 2. The breath in that clip is
longer than 800 ms, and the dangling-word rule cannot see it: the transcript at the
breath ends on "…before us", a complete clause that looks finished. Measured with a
longer window, the same clip is one turn at 1200 ms (12.58 s captured, 1.2 s to
transcript) and at 1600 ms. So 800 ms buys 400 ms of latency and still cuts this reader;
1200 ms keeps the sentence and costs the sub-second target on long turns.

The way to have both is not a longer window but a cancelled reply: start the reply as
usual, and if speech resumes before the first audio is out, drop the reply and merge the
new speech into the same turn. That is a decision for the owner, not a tuning value, so
it is written down here and not implemented.

## 11. Round 5b: the cancelled reply

A reply now starts in the background the moment the turn closes. If the person speaks
again before the first sound is out, the reply is dropped and the new words are added to
the same turn, so the assistant answers the whole sentence once.

Two limits, both from the owner:

- Cancel only while nothing has been heard. Once the first chunk is produced the reply
  runs to the end, and later speech is a new turn: cutting him off mid-word is worse than
  a late answer.
- The merged turn is transcribed again from the start, so a different intent replaces the
  old one. Two answers are never stitched together.

Measured in the file harness, with a reply that takes 300 ms to its first clause and a
400 ms window:

| breath between the halves | what happened                                        |
| ------------------------- | ---------------------------------------------------- |
| 250 ms                    | first reply cancelled, second turn heard both halves |
| 500 ms                    | same                                                 |
| 900 ms                    | same                                                 |

What that does not prove: where the boundary sits. The file harness plays audio far
faster than real time, so speech always arrives before the reply's first sound and every
breath merges. On a real microphone the boundary is the time to first audio, which the
same harness measured at 300-600 ms. The merge therefore catches a breath up to about
half a second; the 1 s breath in clip 2 still needs a longer window or a real playback
clock, and that remains the open item.

## 12. Round 6: the text appears while he is still talking

`loop.ts` takes an `onPartial(text, atMs)` callback and refreshes it while the person
speaks. Each refresh decodes the whole utterance so far and replaces the previous text,
so the screen shows one growing sentence rather than a stitched one.

Two things were tried and one was rejected:

- 400 ms cadence on a 1 s overlap, merged word by word. Rejected: whisper rewrites the
  earlier words each time, the overlap never matches exactly, and the text stutters
  ("Mr. Cloth Mr. Quilter is... the ap--"). Decoding short slices instead is worse: 400 ms
  of audio came back as "Mr. Cloth filters see a".
- 1200 ms cadence, full utterance each time, newest text replaces the last. Kept.

Measured on the three human clips, real-time paced frames, tiny int8, 1 vCPU:

| clip | length | partials | first text appears | decoding left at the close | final transcript                               |
| ---- | ------ | -------- | ------------------ | -------------------------- | ---------------------------------------------- |
| 0    | 5.9 s  | 4        | 1.2 s into speech  | 1 ms                       | full sentence, correct                         |
| 1    | 4.8 s  | 3        | 1.2 s into speech  | 0 ms                       | full sentence, correct                         |
| 2    | 12.5 s | 5        | 1.2 s into speech  | 0 ms                       | first half (the turn still splits, section 10) |

So the words are on screen from about 1.2 s after he starts, and when he stops the text
is already there: the decode that used to happen after the silence is gone, because the
last partial covered the end of the utterance. The reply can start on the text that is
already visible.

What it costs: one decode every 1.2 s of speech. On this machine that is 450 ms per
decode at a 5.9 s utterance, about 37 % of one core while he talks; on a laptop with the
same model it is 150-250 ms. The cadence is a setting (`partialEveryMs`).

What it does not do: it does not make the text appear at 300 ms. That needs a streaming
recogniser (sherpa-onnx online zipformer, 160 ms chunks) instead of an offline whisper
window, which is a different model and a different measurement.
