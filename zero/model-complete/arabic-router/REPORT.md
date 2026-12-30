# zero_arabic_router — report (2026-12-29 ~06:20 Cairo)

Local only, nothing pushed. Original code, stdlib only, synthetic
data only. The staged folders (zero-pipeline, zero-moe-router,
zero-sync, zero-screen-diff) were read only, not edited; derivative
names match theirs.

## Done

New folder `~/workspace/zero-arabic-router/`:

- Arabic normalisation: diacritics, tatweel, alef/ya/ta-marbuta/hamza
  variants, elongation, Arabic-Indic digits, Gulf/loan letters,
  Gulf/Egyptian/MSA dialect spellings canonicalised to one token,
  Arabizi-lite keyword coverage.
- Intent routing to core/security/code/media/game/research/creative/
  phone/data with weighted phrase/strong/weak evidence, secondary
  derivative, confidence, and matched-keyword evidence.
- Fail-safe escalation to big Zero: no evidence, weak-only evidence,
  low confidence, near-tie between derivatives, mixed-language
  ambiguity, very long requests. Reasons are returned, not hidden.
- Instant Gulf-Arabic ack per derivative + escalation pool: short,
  varied, never repeats back-to-back, never claims completion.
- Dialect hint (gulf/egyptian/msa/arabizi) by marker counting.

Two real bugs found and fixed while measuring: Arabic ؟ stuck to the
last word and broke phrase matching (التحقق بخطوتين؟ missed), and one
token could double-count via two candidate forms (أصلح/صلح).

## Evidence (measured locally, synthetic set)

- Tests: **36/36 pass** (`python3 -m unittest`), plus 2 doctests.
- Synthetic set: 144 labelled utterances, balanced 36 each Gulf /
  Egyptian / MSA / Arabizi-lite, 16 per derivative.
  - Primary accuracy: **144/144 = 100% overall and per dialect**.
  - Clear cases wrongly escalated: **0/144**.
  - Edge cases (ambiguous/unknown/mixed, escalation decision only):
    **12/12**.
  - Ablation with normalisation disabled: 95.83% overall, MSA drops
    to 83.33% — normalisation is what carries diacritics/ة/أ spellings.
- Latency: p50 **150.4 µs**, p95 239.1 µs, p99 319.0 µs per route,
  28,800 calls, **local CPython 3.12.3 on this machine — not a phone
  measurement**.

## Honest limitations

- **100% is synthetic-set consistency, not real-user quality.** The
  utterances were invented by the same author as the keyword tables,
  and three coverage gaps found by the bench were then fixed. Real
  Arabic will hit vocabulary and phrasings this table does not know;
  those fall to escalation, which is the designed fail-safe, but the
  escalation rate on real speech is **not measured**.
- Keyword system, not a language model: no semantics, weak negation
  handling (ties escalate), no sarcasm, small hand-written vocabulary,
  Arabizi is a word list rather than transliteration, dialect hint is
  marker counting and will mislabel short utterances.
- Latency is local CPython; phone latency/battery are not measured.
- No integration into Mute/Mute Phone yet; this is a standalone module
  ready to wire in front of the staged pipeline's classify step.

## Files (bytes / sha256)

| file | bytes | sha256 |
|---|---:|---|
| zero_arabic_router.py | 20767 | 4c96be460d8bf78b891a27252cb499e211d979f173476e72b88034eedf19e3a2 |
| synthetic_cases.py | 12534 | de553ee4d76f30d272e4c14496f28941a25a70c8e063196501a8dc5c8b3f1c63 |
| test_zero_arabic_router.py | 7353 | 50780a76a8895524772d7cad4c909630408d5dc94c7c35a48ad1e87365985555 |
| bench.py | 4437 | af509a66076038fd61f60390a43f7dd1947b64247af584afeecea474e87a11eb |
| results.json | 4459 | 0beb02e9bb7b0072db36787ba25b47a84025dcfa5fa0a1167251b59e49da0408 |

## Next

1. Wire in front of zero-pipeline's classify step (separate batch,
   staged folders untouched here) and re-run its tests.
2. Grow vocabulary from real failures only (consented utterances from
   Ansy first), tracking escalation rate as the honest quality signal.
3. Measure on-device latency/battery inside Mute Phone when integrated.
