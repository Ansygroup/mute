# zero_arabic_router

Original, stdlib-only Arabic normalisation + intent routing for small
Zero. Built 2026-12-29. Nothing pushed; local prototype only.

## What it is

A keyword system, **not a language model**. It does not understand
Arabic. It normalises the many ways the same word gets typed, matches
weighted keyword evidence, and routes to Zero's internal derivatives
(`core` + `security` / `code` / `media` / `game` / `research` /
`creative` / `phone` / `data` — the same names the staged
zero-moe-router / zero-pipeline use). The user only ever sees one
Zero; derivative names are internal. Weak or ambiguous evidence
escalates to big Zero instead of guessing.

## Normalisation

- Diacritics (tashkeel), tatweel, Quranic marks removed
- Alef variants (أ إ آ ٱ → ا), ى/ئ → ي, ة → ه, ؤ → و, standalone ء dropped
- Gulf/loan letters چ گ ڤ پ folded; Arabic-Indic digits → Western
- Letter elongation collapsed (سلاااام → سلام)
- Arabic punctuation (؟ ،) never sticks to a word
- Dialect spellings canonicalised: ابغى/عايز/أريد → ابغي,
  شنو/إيه/ماذا → ايش, ازاي/شلون → كيف, دلوقتي/الآن → الحين,
  كده → كذا, أوي/جداً → واجد, مش → مو, اعمل → سوي, …
- Light candidate forms per token for matching: ال/clitic stripping
  (والكود → كود), common suffixes, verb prefixes, and the ة-possessive
  repair (بطاريتي → بطارية). Shallow guesses, not a stemmer.
- Arabizi-lite keywords included (3ayez, le3ba, ba7th, she3ar, …) plus
  the English tech words people mix in (bug, refactor, csv, …).

## Routing and escalation

Phrases weigh 3.5, strong words 2.2, weak/context words 1.0; one token
scores at most once per derivative per tier. `route()` returns
`primary`, `secondary`, `scores`, `confidence`, `escalate_big`,
`escalation_reasons`, `normalized`, `dialect_hint`, `mixed_language`,
`matched`, an instant Gulf-Arabic `ack`, and `visible_model: "Zero"`.

Escalates to big Zero on: no keyword evidence, only weak evidence,
confidence < 0.55, a near-tie between derivatives, mixed
Arabic/Latin with ambiguity, or a very long request (>60 tokens).

The ack is short, Gulf, varied (never repeats back-to-back), and never
claims the work is done — only that Zero has it and is starting, or
that it is being escalated for a deeper look.

## Use

```python
from zero_arabic_router import ArabicRouter, normalize_arabic
r = ArabicRouter()
out = r.route("عايز أصلح الكود بتاع بايثون دلوقتي")
# primary=code, dialect_hint=egyptian, ack="حاضر، أبدأ أصلحها."
```

CLI: `python3 zero_arabic_router.py "ابغى احمي كلمه المرور"`

## Files

- `zero_arabic_router.py` — normaliser + router + ack pools
- `synthetic_cases.py` — 144 labelled synthetic utterances + 12 edge cases
- `test_zero_arabic_router.py` — 36 tests (`python3 -m unittest`)
- `bench.py` / `results.json` — synthetic accuracy + local latency
- `REPORT.md` — measured results, sizes, hashes, limitations

## Honest limits

Keyword matching only: no semantics, no negation handling beyond
escalation on ties, no sarcasm, vocabulary is hand-written and small,
Arabizi coverage is a word list not transliteration, dialect hint is
marker counting. Accuracy numbers are on a synthetic set written by
the same author as the keywords — see REPORT.md. Real Arabic quality
needs real (consented) utterances and, eventually, the real Zero
model; this module is the fast local first step and the fail-safe.
