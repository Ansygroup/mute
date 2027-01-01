# Zero — context lifetime merge (Arabic fix × persistent/transient)

- Run: 2026-12-29T12:49:10+02:00 → 2026-12-29T12:49:10+02:00 (Africa/Cairo)
- Kind: **original synthetic prototype, measured locally. No real user data, no copied code.**
- Files: `context_lifetime.py`, `run_eval.py`, `results.json`, this `SUMMARY.md`
  (all in `~/workspace/zero-restart-20261229/context/`)

## What was merged
1. **Arabic tokenisation fix** carried in: Unicode token regex (not `[a-z0-9]+`),
   diacritic/tatweel stripping, folds (إ/أ/آ→ا, ة→ه, ى→ي, ؤ→و, ئ→ي), light
   prefix/suffix stemming, small synonym bridge (variant→canonical).
2. **Lifetime separation**: `persistent` (long-term) vs `transient` (session, TTL).
   Transient entries expire and are cleared at session end; they are **never
   auto-promoted**. Promotion transient→persistent and direct persistent writes
   are **consent-gated, fail-closed** (`consent is not True` ⇒ refused).
   Search merges both stores, drops expired, tags provenance `[persistent]/[transient]`
   in the context pack (top-5, byte budget).

## Measured (synthetic denominators stated; recall@5)
| Test | Result |
|---|---|
| Legacy `[a-z0-9]+` zero-token Arabic docs | 80/80 |
| New tokenizer zero-token Arabic docs | 0/80 |
| Exact query, anchor noun kept | 80/80 (100.0%) |
| In-lexicon synonym verb (يعشق→يفضل), anchor kept | 80/80 (100.0%) |
| Fold/diacritic/tatweel variant, anchor kept | 80/80 (100.0%) |
| Anchor-removed paraphrase (generic word) | 5/80 (6.2%) |
| Out-of-lexicon synonym, anchor swapped (قهوه→بن, سياره→مركبه…) | 5/20 (25.0%) |
| Transient recall before TTL expiry | 40/40 |
| Transient recall after TTL expiry | 0/40 (want 0) |
| Expired entry promotion succeeded | 0/10 (want 0) |
| Promote without consent succeeded | 0/20 (want 0) |
| Direct persistent write without consent succeeded | 0/20 (want 0) |
| Promote with consent succeeded | 20/20 |
| Promoted recall after session clear | 20/20 |
| Non-promoted transient recall after clear | 0/20 (want 0) |
| Avg top-5 pack | 363.8 B vs naive 80-doc dump 4710 B (−92.3%) |

## Honest limits
- **Paraphrase is still weak, exactly as before**: once the anchor noun is removed
  or swapped for a synonym outside the tiny bridge, recall collapses
  (5/80 and
  5/20 —
  both exactly the chance level of top-5 tie-breaking, i.e. zero semantic signal).
  The 80/80 numbers only prove the tokenizer/fold/bridge path when the anchor survives —
  they are **not** semantic understanding. Fix needs embeddings or a much larger
  lexicon, neither measured here.
- Synthetic templated docs (80 unique anchor nouns, 4 templates); no real
  conversations, dialect, typos, negation, or multi-fact interference tested.
- Consent here is a boolean gate in a prototype — no UI, audit log, revocation,
  per-fact sensitivity classes, encryption, or persistence to disk.
- Pack reduction is vs dumping all 80 synthetic docs; not comparable to a real
  context window or the earlier ~987 B pack on different data.
- In-memory only, single process; no concurrency, dedup, conflict/update semantics
  (a newer fact contradicting a persistent one is not resolved).

## sha256
- `context_lifetime.py` `0d85d565b07947b6076fc40d82fc858b4939e81487f19e0d2c025ad6289d32ef`
- `run_eval.py` `8434de84cb9cf0135939af6d8af5954932b315955cca96e1ce8e369e8a52fccd`
- `results.json` `420dd47aed6d0d2c264afe8632f345394b52df2e300871cea3d47991389559ce`
- `SUMMARY.md` — hash reported externally after write (cannot contain its own).
