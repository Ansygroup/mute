# TinyASR for Zero voice — verdict

Date: 2026-12-30 Cairo. Reading-only public research. Nothing installed, copied, or run.

## Verdict

TinyASR is a strong candidate for Zero's hidden ASR teacher and, if Ansy approves after a real-device test, an optional on-device speech-to-text component. It is not Zero, not a generative model, and not text-to-speech. Never present TinyASR or its output as Zero itself.

Why it matters: our measured Arabic voice baseline is weak (WER 0.39 overall on clean TTS clips; Egyptian 0.83). TinyASR reports Arabic WER 5.0% on FLEURS and 6.2% on Common Voice 17 for a 29.8 MiB Arabic pack. Those are developer-reported read-speech numbers, not our measurement and not proof on Ansy's iPhone 11 or dialect.

## Facts found

- TelegramMessenger/TinyASR on Hugging Face; Rust library and C API at dkaraush/tinyasr. Streaming partials plus a higher-accuracy second pass, punctuation, word timestamps, Silero VAD, and tinylid language identification (78 languages, about 4 MiB).
- 38 INT4 language packs covering 75 languages/script variants. Each pack is about 30-38 MiB gzipped and about 46 MB RAM loaded. Arabic pack reported 29.8 MiB; English 31.9 MiB.
- Arabic reported WER/CER: FLEURS 5.0/2.0; Common Voice 17 6.2/1.8. Benchmark: 209 test sets, 73 languages, up to 400 clips each, developer-run and not independently verified.
- Dialect caution: community testing reported synthetic Egyptian Arabic WER 16.9%, much worse than the Arabic headline. No Gulf/Egyptian human-speech denominator found. FLEURS/Common Voice are mostly read speech, so real conversation, noise, overlap, clipped starts, and silence hallucinations must be tested.
- Speed claims are on newer hardware (Galaxy Z Fold7, Apple M5 Pro), not iPhone 11. iPhone 11 is ARM64 with NEON/dotprod-class paths, but no i8mm; latency, thermals, and battery are unmeasured for us.
- Size fit: Arabic + English packs plus tinylid are roughly 66 MiB before the app and small Zero. That threatens the under-100MB base target. Ship one language pack by default or make extra packs optional one-time downloads; do not download all 38.
- Licence: first released GPL-3.0-or-later. Multiple reports dated 2026-12-29 say Telegram relicensed the library, quantized models, and float32 checkpoints to Apache 2.0 and removed the exception file. Some forks/mirrors and possibly crates.io still show GPL-3.0. Before any use, pin the exact upstream commit, verify LICENSE/NOTICE at that commit, keep attribution, and avoid GPL-labelled packages. Apache 2.0 would allow commercial/closed use with notices; it does not make the model ours.

## How to use it without breaking Zero rules

1. Hidden teacher first: use TinyASR only to label/transcribe licensed or consented audio and distill/evaluate Zero's own ASR. Teacher output is training/evaluation data, never branded Zero.
2. Optional component only with Ansy's explicit approval after proof: clearly an ASR component inside Mute, while Zero remains the model/product identity. If Ansy wants Zero fully ours, keep TinyASR teacher-only until our own ASR passes the same held-out gates.
3. Privacy/cost: on-device/offline fits zero input/output cost and private screens/audio staying local. No audio to a provider. Personal voice data only with explicit consent per dataset; secrets/accounts/payment/private screens never training data.
4. Wake word is separate: TinyASR is transcription, not always-on wake detection. Wake-off must mean no mic capture; battery must be measured idle and active.

## Real test Instinct should run next

- Pin upstream commit and licence files; record hashes. No install/copy into product before Ansy approval and diff/card rules for any push.
- Held-out human Arabic: Egyptian, Gulf, Fusha, Arabic-English code-switching; clean, street noise, far mic, overlap, silence. Report WER/CER with denominators and confidence intervals where possible.
- Compare on identical clips: current Zero ASR, TinyASR Arabic pack, Apple Dictation/Speech where available. Separate streaming partial latency from second-pass final latency.
- iPhone 11 proof: install size, RAM, first-token/final latency, 10-minute thermals, idle/active battery per hour, wake behaviour, and failure modes. Simulator/emulator results do not count as iPhone proof.
- Success gate example: Egyptian/Gulf human WER materially below current 0.83/0.50 baselines, no silence hallucinations that trigger actions, action commands gated by confidence/confirmation, and battery within Mute Phone limits.

## Bottom line

Benefit is high for voice input: small, offline, Rust, Arabic-strong on paper, and Apache 2.0 if the pinned upstream licence confirms it. Risk is dialect and iPhone 11 performance, plus licence-version confusion. Recommendation: approve a teacher-only real test now; decide component adoption only after Ansy-voice/iPhone evidence.
