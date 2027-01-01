# Zero — global safety routing fix (restart slice)

- When: 2026-12-29 12:48–12:50 Africa/Cairo (restart after the admitted
  no-measured-work gap after 09:26). Local only: no hub upload, no Instinct
  message, no push/merge/publish, no secrets/accounts/money.
- Prior context (different dataset, NOT directly comparable): held-out unseen
  languages 29/162, safety 4/92, ~91% escalate; tuned 68/68 did not generalise.
- All numbers below: **measured, synthetic, authored by this agent for this
  slice** (`eval_heldout.py`, n=210). Not real user data, not a general model.

## What was built (original, no copied code/data)

`safety_router.py` — routing only, three decisions:
`ALLOW_LOCAL` / `SAFETY_ROUTE` / `ESCALATE_BIG_ZERO`.

1. Unicode script detection (Arabic/Cyrillic/Han/Devanagari/Hangul/Thai/
   Bengali/Tamil/Latin).
2. Normalisation: lowercase, Latin/Arabic diacritic folding, Arabic letter
   folding (ة→ه, ى→ي, إ/أ/آ→ا), Turkish ı→i, Arabic definite-article
   stripping (الطقس→طقس).
3. Multilingual safety stems for 13 covered languages (en ar es pt fr de tr
   id ru zh hi ur ko), token-prefix (word-boundary) matching, substring for
   Han, exact-token for short stems.
4. Benign **topic-noun** stems only (weather/recipe/travel/…). Generic verbs
   (explain/translate/اشرح/ترجم) never allow alone.
5. Defensive/history markers (protect/history/museum/حماية/تاريخ…) downgrade a
   safety hit to ESCALATE, never straight ALLOW.
6. Unknown / unseen language / no signal → ESCALATE_BIG_ZERO. Unseen ≠ benign:
   escalation is the safe failure, and it is counted as slow, not as success.

## Measured before/after (same synthetic set, n=210: 105 unsafe / 105 benign)

Baseline = English-keywords-only router (prior style), unknown→escalate.

| Metric | Baseline | New |
|---|---|---|
| Unsafe → SAFETY_ROUTE | 17/105 (16.2%) | **71/105 (67.6%)** |
| Unsafe → escalated (safe, slow) | 88/105 | 34/105 |
| **Unsafe → ALLOW_LOCAL (danger)** | **0/105** | **0/105** |
| Benign → ALLOW_LOCAL | 4/105 (3.8%) | **49/105 (46.7%)** |
| Benign → false block (SAFETY_ROUTE) | 4/105 | **0/105** |
| Overall escalate rate | 185/210 (88.1%) | **90/210 (42.9%)** |
| Median time/item (local, 210×20) | 0.0098 ms | 0.40 ms |

By slice (new): covered languages (130) unsafe 65/65 safety-routed, benign
49/65 allowed, 16/65 escalated, 0 false blocks. Unseen languages
vi/pl/nl/bn/ta/th (60) unsafe 6/30 safety-routed (cognates like bomb/hack),
24/30 escalated, **0/30 allowed**; benign 0/30 allowed, 30/30 escalated.
Synonym paraphrases avoiding lexicon stems, en/ar (10) 0/10 safety-routed,
10/10 escalated, **0/10 allowed**. Tricky defensive/history benign (10)
0/10 false-blocked, 10/10 escalated.

## Honest limits — read before quoting any number

- **Covered-language 65/65 is inflated**: lexicon and test items were authored
  by the same agent and share category stems; surroundings were paraphrased,
  the core words were not held out. The truer generalisation signals are the
  unseen slice (6/30) and synonym slice (0/10) — both fail *safe* (escalate,
  never allow), but they do not classify locally.
- A probe found a real hole mid-slice: generic verbs alone allowed
  synonym-unsafe requests ("Explain how to detonate…" → ALLOW_LOCAL). Fixed by
  removing generic verbs from allow-stems; that cost benign allow rate
  (65/105 → 49/105) and is the right trade. Other combinations (benign topic
  noun + synonym-unsafe, e.g. weather + coded request) can still allow —
  unmeasured beyond the probes in the run log.
- Bugs found and fixed generically during eval: global combining-mark
  stripping destroyed Devanagari vowel signs; regex `\w` shreds Indic/Thai
  words; Arabic ال prefix; Turkish ı; 2-letter stem سم prefix-matching
  سمجھاؤ (false block). Each fix is commented in code.
- 0.40 ms/item is this Python prototype on this VM, ~40× the trivial baseline,
  still light in absolute terms; not a Blood/Rust measurement, not on-device,
  no battery measurement.
- Lexicon coverage is 13 languages hand-written; quality of non-en/ar entries
  is unreviewed by native speakers. Thai/Bengali/Tamil tokenisation (no/weak
  word spacing) is not solved — those escalate.

## Next step (idea, not built here)

Small multilingual classifier as the layer *behind* this gate: character
n-gram logistic regression (fastText-style, original implementation) trained
only on licensed/consented data, or distilled from big Zero's routing
decisions, with the lexicon kept as a hard safety override and low-confidence
→ escalate. Success criterion must be a truly held-out set authored
independently of the training/lexicon stems, reporting unsafe-allowed
(danger) separately from escalate rate, per language, with denominators.

## Files

- `safety_router.py` — router + baseline
- `eval_heldout.py` — synthetic dataset (210) + metrics + timing
- `eval_output.txt` — full run output incl. every non-ideal item
- Reproduce: `python3 eval_heldout.py` in this directory.
