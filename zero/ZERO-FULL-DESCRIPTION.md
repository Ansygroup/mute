# Zero — full description and where we reached (2026-12-30 Cairo)

Zero is Mute's own realtime model: one visible model in Mute (computer) and Mute Phone (Zero hidden on the phone main screen, branded Mute only). Blood is the light decision/routing/gates language in the core; Rust is safety/fallback/execution. Target: powerful generative, fast, light, live (screen/image/video, cursor/scroll, talk+listen, all file types in/out, image generation, internet/live data), instant reply first, zero cost input+output, decision+generation free and instant. Global, not Arabic-only; interface English LTR, system understands/speaks all languages.

## Architecture
- Small Zero on device: downloads automatically with Mute Phone/laptop Mute, starts immediately, learns there within a size cap, updated without growing.
- Big Zero in own cloud 24h: routes to hidden specialist derivatives (Security/Code/Media/Game/research/daily); user sees one Zero, not all derivatives download. Improvements small->big only with consent + anonymisation.
- Hidden teacher approved for training/distillation only, never called Zero or presented as Zero. Licensed data only, consent off by default, fail-closed anonymisation, secrets/accounts/payment/private screens never to teacher/provider, held-out gates, rollback.
- Five pillars, every change measured: context, lightness, speed, evolution, real-time.
- Blood in core incl. live-transport trial with Rust safety/fallback; secrets/accounts/payment never through Blood's unaudited crypto/TLS. Blood has no generative model; Blood projects (marrow, microgpt-blood, llama.blood, hnsw, BloodDB, bctx, bloodwall, dracula) are engines/ideas only, original measured slices, no copied code. haemoglobin is a joke wrapper, not adopted.
- book-to-skill / knowledge-compiler / ECC / OpenFactory / Argus / huashu-design: ideas only, rebuilt original internal, no public skills installed/copied.
- TinyASR: hidden ASR teacher candidate (Arabic pack ~29.8MiB), dialect + iPhone 11 unmeasured, licence pin required.

## Measured (real, 2026-12-30)
- Routing real Ansy-style requests 18/24 -> 24/24 after fixes (same cases, held-out independent still owed), p50 0.266ms.
- Safety 11/12 -> 12/12, dangerous 8/8 gated.
- Context real Mute source 10/10 top-3, 8/10 first; saved index query p50 0.023ms after ~250ms build; persistence/invalidation owed.
- Generation 0/6 trained generative; deterministic skill replies 6/6, held-out 4/6 (labelled skill, not model).
- Arabic voice WER 0.39 clean TTS, Egyptian 0.83; human dialect/device unmeasured.
- Knowledge compiler original trial 9/10 top-2, context ~4x smaller. ECC loop gate 2/9 complete. Argus supervision 10/10 + gate 13/13 constructed.
- Synthetic/local labelled synthetic; no on_windows:true yet, no iPhone 11 measure.

## Missing / next
Trained generative model, real training + Big Zero cloud, device learning, strong Arabic/dialect/global ASR/TTS, eye/OCR/screen on device, semantic context/paraphrase, calibrated confidence, saved index invalidation, Windows/iPhone/battery measurement. Training/measurement on five free GitHub environments (Windows/Mac/Linux runners + iOS simulator/Android emulator, not real devices) after this clean batch; workflow file by Ansy by hand (GitHub App 403 on .github/workflows/*). Instinct develops Zero every 5 minutes and finishes Mute Phone; Muse directions/review in PCP only. Zero is NOT finished.
