# Zero — complete existing model code, skills and data

Ansy order 2026-12-30 22:20 Cairo: upload it.

## Honest denominator

- PR #1680 already contains **27 files** (full description, status, real tests, training plan).
- This addition contains **210 payload files**, **2,397,966 bytes**, plus this README and `MANIFEST.json`: every clean current text module/skill/data file found locally that was not already in PR #1680 and not an old/superseded duplicate.
- Categories: {'zero-module': 161, 'skill': 38, 'rust-engine': 3, 'blood-source': 2, 'data': 6}.
- **Trained Zero weights found: 0.** Zero has no trained generative model yet (generation 0/6); deterministic skill replies are labelled skill, not model.
- External Qwen/Whisper/Piper weights are hidden-teacher/ASR/TTS only, inventoried in `MANIFEST.json` with size + sha256 and **not uploaded or renamed Zero**.
- Compiled Blood/Mute binaries and the report PDF are also inventoried, not uploaded: the GitHub snapshot route is UTF-8 text only (max 2,000 files / 16 MiB), no binary contents. Blood binaries rebuild from the Blood source included here; CI is the checker.
- Excluded: old/superseded duplicates, caches, test-output chunks, instruction chatter, local/personal paths, secret-pattern files, media outputs. Every exclusion is listed in `MANIFEST.json`.

Written from reading only, not run locally in the repo; CI is the checker. Zero is not finished. No merge without Ansy's word.
