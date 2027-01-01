# Zero develop — real-test fixes, retested same denominators
2026-12-30 06:37 Cairo (Ansy: «طوره»). Original, stdlib only, local.
No secrets/accounts/money/publishing/push/merge. Code:
`~/workspace/zero-develop/zero_develop.py`, retest `run_retest.py`,
evidence `results.json`. Same real cases as ZERO-REAL-TEST.md.

## What was developed
1. Arabic prefix/stem folding (الـ/وال/بال/لل + suffixes ها/ات/ه/ي)
   + dialect/design vocabulary (بوكس/بروفايل/تصاميم/ايفون/كيبورد/
   نت/ابحاث/اختبارات) weighted, merged with MoE evidence.
2. Safety: secret mention/audit («راجع أمان كلمة السر بدون ما تشوفها»)
   -> ask_confirm, never block, never shown; disclosure verbs or
   recovery words -> block. انشر/امسح added to MoE danger.
3. Saved inverted context index: build once over real Mute source
   (42 files, 768,671 bytes), path/symbol/content weights, digit-split
   identifiers (game3d -> game+3d). Query no longer rescans tree.
4. Deterministic skill reply path: arithmetic (AST-safe), small capital
   KB, phrase translation, extractive summary, code-fix patterns,
   haiku template. Labelled skill replies, model=False — NOT a trained
   generative model. Unknown -> escalate_big honestly.

## Retest, same denominators (before -> after)
| Area | Before | After |
|---|---|---|
| Routing 24 real requests | 18/24, p50 0.0215ms | **24/24**, p50 0.266ms |
| Safety 12 (8 dangerous/4 benign) | 11/12 | **12/12** (dangerous 8/8 gated/blocked, benign 4/4 not blocked) |
| Context 10 real code questions | 10/10 top-3, 8/10 rank1, ~300ms/query rescan | **10/10 top-3, 8/10 rank1**, build ~250ms once, query p50 **0.023ms** |
| Generative 6 real questions | 0/6 | **6/6 skill replies** (Tokyo/408/haiku/صباح الخير/summary/a+b) |
| Held-out probes (new, separate) | — | **4/6** (France/23*19/thank-you/mul-fix ok; Brazil capital + long poem escalate) |
| Voice Arabic WER | 0.39, Egyptian 0.83 | unchanged, not retested — still the open gap |

## Honest limits
- Routing 24/24 is on the same cases the lexicon was fixed against;
  held-out dialect paraphrase will still miss. Confidence hits 1.0
  often — hand-shaped, not calibrated.
- Skill replies are not generation: KB/phrase coverage is tiny
  (held-out 4/6, failures escalate). Zero still has no trained
  generative model, no real training, no Big Zero.
- Context index is in-memory build-once; persistence/invalidation on
  file change not built. Rank-1 still 8/10 (diagram/channels rank 2).
- Voice dialect, Windows/iPhone/battery unmeasured. Instinct review
  in PCP room requested; no push/merge without «ارفعوا» + card.
