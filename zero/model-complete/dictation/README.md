# Zero dictation pipeline — piece 3/7 (measured, original)

**Honesty label first: this is not ASR.** No microphone, no audio model, no
speech recognition. Synthetic frames carry an embedded token hint and the
"transcript" is a deterministic stand-in decoder over a small original
vocabulary. What is real and measured here is the *pipeline shape* around a
future recognizer: VAD-like chunking → instant ack → partials → endpoint
final → barge-in interrupt/redirect, with global language-tag handling.
Stdlib-only Python, synthetic data only, no copied code/assets/text.

## Run

```sh
cd ~/workspace/zero-dictation
python3 -m unittest -v test_dictation   # 14 tests
python3 bench.py                        # writes results.json + MEASUREMENTS.md
```

## Design

20 ms synthetic frames (`Frame`: seq, t_ms, energy, token hint, raw lang tag).
The VAD may only look at `energy`; the token hint is read only by the
stand-in decoder, which is exactly the cheat that a real ASR must replace.

| Stage | Rule | Synthetic-timeline mark |
|---|---|---|
| Onset / instant ack | 2 consecutive frames ≥ 0.35 energy | ack at +20 ms, before any partial |
| Interrupt (barge-in) | 4 sustained frames while assistant speaks | +60 ms; redirect token → `redirect` event |
| First partial | ≥4 speech frames, then on each new token | +60 ms |
| Chunk | every 50 speech frames (1 s) and at final | — |
| Final | 15 silence frames of hangover | +300 ms after last speech frame |
| Discard | short (<4 frames) or tokenless burst (cough/click) | accounted, never transcribed |

Events: `ack`, `partial`, `final`, `chunk`, `interrupt`, `redirect`,
`language_switch`, `discarded` — each with utterance id, synthetic t_ms,
processing wall timestamp, canonical language, and detail (latencies,
`stand_in_not_asr: True` on partial/final).

Language tags: BCP-47-shaped normalization (`ar_eg` → `ar-EG`,
`zh-CN` → `zh-Hans-CN`, legacy `iw` → `he`), fallback chain
(`zh-Hans-CN > zh-Hans > zh > und`), RTL flag (ar/he/fa/ur/…), unknown or
malformed input → `und` without raising. Ack phrases and stand-in vocabulary
for 14 primaries (ar, en, es, fr, de, pt, hi, ja, zh, ru, tr, id, ur, ko);
anything else gets an English ack and honest `[tN]` placeholders — never
invented words. Mid-utterance language switches are detected per token
segment and each segment decodes in its own language; zh/ja join without
spaces. Samples for 26 tags are in `MEASUREMENTS.md` / `results.json`.

## Measured (bench.py, this machine; wall numbers vary per run)

Main bench: 2,000 synthetic utterances across 20 language tags, one
continuous pipeline, 86,089 frames (1,721.8 s of synthetic timeline).

- Finals 2,000/2,000, acks 2,000, first partials 2,000, chunks 2,000
- First ack: synthetic p50/p95/max = 20/20/20 ms (design constant);
  processing wall p50 5.97 µs, p95 13.14 µs, max 1,037 µs
- First partial: synthetic 60/60/60 ms;
  processing wall p50 18.36 µs, p95 40.68 µs, max 1,413 µs
- Final endpoint delay: 300 ms after last speech frame (hangover constant)
- Throughput: 95,073 frames/s processing (0.9055 s wall for the bench)
- Chunk loss: **0 / 37,974 speech frames** (rate 0.0); tokens reaching
  finals 12,658/12,658, discarded 0

Interrupt bench: 360 scenarios (60 each: barge-in, redirect-token,
barge-in in another language, 3-frame cough, 1-frame click, silence),
assistant speaking in every scenario.

- Correctness: **360/360**, false positives 0, false negatives 0
- Chunk loss across scenarios: 0 / 1,680 speech frames

These denominators are synthetic and the scenarios are clean-cut by
construction — 100% here proves the state machine, not real-world voice
performance. Wall latencies are Python compute while feeding frames as fast
as possible; they exclude microphone, model, network and TTS time, which
will dominate any real system by orders of magnitude.

## Critique vs a legendary realtime voice bar

Blockers, in the order they would hurt:

1. **No ASR at all.** Token hints are embedded; recognition accuracy is
   undefined, not 100%. Legendary needs streaming ASR with strong Arabic
   (Egyptian/Gulf/Levantine/Maghrebi dialects, not just MSA), Arabic–English
   code-switching mid-sentence, names, numbers/dates, punctuation and
   optional diacritics — plus global coverage far beyond 14 vocabularies.
2. **Energy-only VAD.** A TV, keyboard, sustained cough or loud room
   false-triggers; a whisper is missed. No noise suppression, beamforming,
   diarization or overlapping-speech handling.
3. **No echo cancellation.** With real speakers, the assistant's own TTS
   would barge-in on itself. AEC + a backchannel policy ("mm-hm" must not
   cancel a reply) are mandatory before interrupt numbers mean anything.
4. **No microphone path.** Capture, sample-rate conversion, OS permissions,
   Bluetooth routing, audio focus/interruptions (calls, alarms), and phone
   battery cost are all absent.
5. **Fixed 300 ms endpoint.** Cuts off slow speakers and mid-sentence
   pauses; feels laggy for short commands. Needs adaptive/semantic
   endpointing using partial-transcript completeness.
6. **Partials never revise.** Real ASR partials rewrite earlier words; Zero
   needs a stable-prefix/commit policy and per-word confidence before it
   speculatively acts on a partial. Side effects must wait for final.
7. **Language is supplied, not detected.** Real language ID per segment,
   dialect ID, and user script preference (zh-Hans vs zh-Hant) are missing.
   Ack phrases ignore gender/formality/dialect; 14 languages is not global.
8. **Redirect is a magic token.** Real redirect is semantic ("stop, instead
   send it to…") and must cancel TTS *and* in-flight tool work atomically.
9. **Latency budget is fictional.** 20/60/300 ms are frame-clock constants.
   The real budget — mic buffer, VAD model, ASR streaming, LLM first token,
   TTS first audio — needs end-to-end measurement on device, with the ack
   covering the gap perceptually.
10. **Privacy/consent unaddressed.** On-device vs cloud ASR, retention of
    audio/transcripts, and a visible listening state must be decided before
    this touches a real mic, especially on Mute Phone.

## Plug-in points

- **Zero:** consume the event stream — `ack` → instant listening surface,
  `partial` → speculative routing only (no side effects), `final` → commit
  to the router with canonical lang + RTL metadata, `interrupt`/`redirect`
  → cancel TTS and in-flight work for `cancelled_assistant_id`.
- **Mute (desktop):** a mic adapter produces frames (energy from a real VAD
  model); replace `decode_tokens` with a streaming-ASR adapter emitting
  (token, lang) segments. UI stays English LTR; transcript direction comes
  from the event's language metadata.
- **Mute Phone:** same event contract behind the OS audio session; wake-word
  and battery gating sit *before* this pipeline, small on-device ASR is the
  fallback decoder, cloud ASR only with consent.
- **Next interface to add:** `FrameSource` and `StreamingDecoder` protocols
  with word-level timestamps and confidence, so the stand-in and a real ASR
  are interchangeable in tests.

## Files

- `dictation.py` — pipeline, language-tag handling, stand-in decoder
- `bench.py` — measurements; regenerates `results.json` + `MEASUREMENTS.md`
- `test_dictation.py` — 14 unit tests
- `results.json`, `MEASUREMENTS.md` — generated measurement output
