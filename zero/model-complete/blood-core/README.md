# zero-blood-core — Blood as Zero's core decision lane (global)

Ansy: «خليه في قلب عادي», «دخلوا», «ماتخليه عالمي مو عربي بس».
Blood 0.0.25 pinned (trial toolchain reused, no new download). Original
code. Interface stays English LTR; Zero understands all languages — this
lane is language-agnostic, Arabic is one strength, not the identity.

## What it is
- `main.blood` — pure Zero decision/routing: derivative (core/security/
  code/media/game/research/creative/phone/data), intent, danger 0-3,
  privacy 0-3, confidence, action (answer/ask_confirm/block/escalate_big),
  Unicode normalisation (Arabic folds + Latin accent folding). Keywords in
  Arabic, English, Spanish, French, German, Chinese, Japanese, Hindi,
  Urdu, Russian. **No file/network/clock/env services declared** — main
  needs only Stdio. JSON v1 in on stdin, JSON v1 out on stdout.
- `zero_blood_core` — compiled binary, 287,920 B. Ship this, never the
  258 MB toolchain.
- `zero_blood_shell.py` — safety shell (stdlib): validates in/out, 2 s
  timeout, vetoes secret/danger regardless of Blood output, falls back to
  an original Python implementation (general Unicode NFKD normalisation)
  if binary missing/fails/bad output. No secrets/accounts/TLS/crypto/
  payment/publishing through Blood.
- `blood_adapter.py` — zero-pipeline hint adapter (additive evidence,
  moe router keeps final say, fail-safe).
- `PATCH-zero-pipeline.md` — exact plug-in patch + Mute endpoint note.
  **Patch-ready, not applied**: zero-pipeline was actively edited at
  06:39-06:41 Cairo (Arabic-router wiring), so it was not touched.
  Mute local also active (interface integration), endpoint noted only.

## Measured (synthetic author-made cases, this machine, 2026-12-29)
- Derivative accuracy **68/68**: ar 18/18, en 18/18, es 4/4, fr 4/4,
  de 4/4, zh 4/4, ja 4/4, hi 4/4, ur 4/4, ru 4/4. Samples only — this
  does **not** prove all languages; keyword routing is shallow by design.
- Latency per decision via shell+spawn: median 1.505 ms warm (50 runs),
  min 1.249 ms. Blood test 1/1, check ok.
- Fallback: missing binary → fallback engine; bad output → fallback.
- Contract: pay/delete → ask_confirm, password → block, greeting →
  answer, bad request rejected, CLI contract ok.

## Limits
Keyword evidence, not understanding; confidence hand-set; Blood-side
normalisation is fold-list based (full NFKD only in shell fallback);
Windows/device unproven; Blood pre-alpha, pinned version, upgrade only
via rewrite + full test + diff review. Next: apply PATCH when
zero-pipeline lands, add its 5 tests, wire Mute endpoint, measure on
device before hot-path use.
