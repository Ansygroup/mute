# Zero speed slice A — context semantic / Arabic lexical fix
Date: 2026-12-29 Cairo. Original, light, synthetic-only, stdlib-only.
No push/merge/publish/accounts/secrets; originals untouched, new module only.
Parent uploads to hub; not uploaded here.

## Bug found (present, confirmed)
`~/workspace/zero-context-lifetime/context_lifetime.py` tokenised with
`[a-z0-9]+`, so Arabic/Cyrillic/CJK/Hebrew/Devanagari text produced **zero
tokens**: lexical overlap always 0, ranking fell back to recency alone.
This is the "Arabic lexical scoring zero tokens" blocker in
`~/workspace/zero-legendary/REPORT.md` piece 9. `zero-context-evolution`
already had Unicode tokens + Arabic folds; `zero-blood-core` had NFKD
normalisation; `zero-live-av` is AV-only (not relevant). This slice merges
those ideas into one drop-in module and adds stemming + a concept bridge.

## What was built
- Unicode tokenisation all scripts; CJK/kana runs emit unigrams+bigrams;
  combining marks kept as continuations (Indic/Thai words don't fragment).
- Normalisation: NFKD, Latin/Greek diacritic strip, Arabic harakat/tatweel
  strip **including U+0653–065F** (NFKD decomposes أ إ آ ؤ ئ to base+hamza
  mark; without this الأمن splits into الا+من), folds ة/ه ى/ي إأآ/ا ؤ/و ئ/ي,
  Persian/Urdu letter folds, Arabic-Indic digits → Western.
- Light stemming: Arabic article/clitic variants + suffixes incl. ة→ت
  pronoun forms (مدرستها → مدرس); clitic strip is a *variant*, not the
  primary stem (بطارية must not become طارية, ببطاريتها must still match).
  English/Spanish/French/German suffix trimming. Small stopword list
  (function + time words, 5 languages).
- Curated cross-lingual concept bridge: 30 concepts, 176 variants
  (Arabic/English/Spanish/French/German). Curated vocabulary, **not**
  learned semantics.
- Inverted index (exact/stem/concept/trigram), IDF scoring, bounded
  trigram-fuzzy fallback only when nothing else matched.
- Drop-in: `tokenize(text) -> tuple[str, ...]` matches
  `context_lifetime.tokenize`, so its index/pack code works unchanged.

## Measured (bench_context.py, synthetic, denominators stated)
Corpus: 20 clusters × 4 docs (AR/EN/ES/AR) = 80 + 12 near-miss
distractors = 92 docs. Queries never verbatim in docs; 4 relevant/query.

| Tier | Recall@5 new | Precision@5 | Recall@5 old `[a-z0-9]+` |
|---|---|---|---|
| Arabic morphology (clitic/suffix/diacritic) | **80/80** | 80/84 | 0/80 |
| Synonym in lexicon, absent from docs | **80/80** | 80/83 | 0/80 |
| Global cross-lingual (FR/DE/EN) | **80/80** | 80/83 | 0/80 |
| **Unseen synonym outside lexicon** | **0/80** | 0/10 | 0/80 |

- Token counts old→new: Arabic 0→3, Cyrillic 0→2, CJK 0→9, Hebrew 0→2,
  Devanagari 0→2, English 2→2.
- False positives: 1/24 unrelated negative queries returned a hit
  ("playing the violin" → child-plays doc, stem play). Precision loss
  above is mostly stem false-merges: مكتب/مكتبة and مدرس/مدرسة share stems
  by design of light stemming. Unseen tier returned 10 hits, all wrong —
  e.g. دار (house in lexicon, institution in query) pulled house docs.
- Speed: index build 92 docs 16.8 ms; search p50 0.038 ms, p95 0.099 ms
  (n=3,120; max 27 ms was shared-CPU jitter, not query-specific —
  worst-query retest showed no slow query). Scale probe 5,000 docs /
  ~2,000-word synthetic vocab: build 2,399 ms, search p50 0.186 ms,
  p95 0.229 ms. Common-term posting lists are the worst case.
- Index size at 92 docs: 249 exact terms, 227 stems, 738 trigrams.

## Limits (plain)
- **Unseen paraphrase is still 0/80.** No embeddings, no learned semantics;
  synonyms outside the 30-concept lexicon miss completely. The 80/80
  tiers are synthetic and lexicon-assisted — flattering by construction,
  not a real-corpus claim. Real fix for unseen = embeddings or a much
  larger lexicon learned through the consent-gated evolution loop.
- Arabic is folds + light stemming, not morphology: broken plurals
  (كتب/كتاب، أموال/مال، أسواق/سوق) do not match. Dialect/Arabizi not covered.
- Stem false-merges (مكتب/مكتبة، مدرس/مدرسة) cost ~4–5% precision here.
- Latency measured on this shared VM, synthetic vocab; not device/battery.
- `min_score=0.9` is absolute IDF, so on tiny corpora (<~10 docs)
  single concept hits can fall below it; tune per corpus size.
- Not integrated into context-lifetime/evolution yet — parent decides;
  integration is a one-line tokenize swap plus optional ContextIndex use.

## Files
| File | Bytes | sha256 |
|---|---|---|
| zero_context.py | 13018 | 606ebffb522a190748ac9c6d945191386495e569c03bfce6b3dce41b66b88fa3 |
| bench_context.py | 11441 | 317f1a49e0cd1a6cba693a93d3a8e863977385330996d1e9ca344215f71f0445 |
| results.json | 5015 | 8f2325f6dfd7d728958ee952c04706a0209982c290b4133ded3d8d8ae35c7b60 |
| SUMMARY.md | (this file; hash excluded, cannot self-hash) | — |

Reproduce: `cd ~/workspace/zero-speed/context && python3 bench_context.py`
(regenerates results.json; timings vary, recall/precision deterministic).
