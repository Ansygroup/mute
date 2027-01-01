# Zero eye — visual token pruner + active vision gate (synthetic original)

Original toy built from general ideas only: visual-token pruning,
distillation-flavoured attention-mass preservation, structured (block)
pruning, and active vision. **Those research directions are not ours**
and no paper/code/text was copied; no specific external claim is made
or relied on here. This is not a real eye, not a real model, and proves
nothing about real screenshots. Free, synthetic, self-contained.

## What it does

1. **Active vision gate** (`gate`): from tree/text signals — tree
   coverage, text confidence, ambiguity, screen novelty, action risk,
   target-found, region hint — decides `skip` (tree/text sufficient,
   pay zero vision), `crop` (look at a region), or `full` (whole frame).
   High risk (≥0.8) always forces a visual confirmation.
2. **Token pruner**: synthetic screens are 48×32 = 1,536 patch tokens.
   Important tokens = patches of text/button/icon elements (mean
   52.1/screen = 3.39% of tokens, denominator for recall). Loud
   decoy patches (photo/ad-like, high contrast+edge, not important)
   punish pure saliency. 25% of elements are low-contrast (hard case).
3. **Proposed score**: text-likeness (edge peaking at mid contrast),
   embedding uniqueness vs screen mean, novelty, small contrast term,
   minus a photo-like penalty (very high contrast AND edge together).
4. **Diverse/structured selection**: 4×4 spatial cells get a floor
   share + per-cell cap + horizontal-run completion bonus, so one loud
   region cannot starve quiet corners.

## Measured (seed 7, 120 synthetic screens; `results.json`)

Recall of important tokens (kept important ÷ all important):

| keep | random | saliency top-k | proposed score top-k | diverse/structured |
|---|---|---|---|---|
| 5%  (76 tok)  | 4.9%  | 0.5%  | 8.2%  | **19.6%** |
| 10% (153 tok) | 10.1% | 33.8% | **51.9%** | 34.9% |
| 25% (384 tok) | 24.9% | 97.5% | **100%** | 98.2% |
| 50% (768 tok) | 50.1% | 100%  | **100%** | 100% |

- Payload proxy (8×float16 + 4 B/token = 20 B): full 30,720 B →
  keep-10% 3,060 B, keep-25% 7,680 B. Linear in keep ratio by
  construction; real token width differs, ratio is the point.
- Selection latency/screen (Python toy, scoring excluded):
  saliency 0.55 ms, score top-k 0.62 ms, diverse/structured 2.63 ms.
- Teacher-mass proxy preserved at keep-10%: score top-k 29.3% —
  mass and importance are **not** aligned (see critique).
- Attention pairs would scale as ratio² (keep-10% ⇒ 1% of pairs) —
  arithmetic, **not measured**; no attention exists here.

Gate (600 synthetic scenarios, ground truth by construction):
exact 546/600 = 91.0%, under-look (dangerous) 0, over-look 54.
Vision cost vs always-full = 37.5% (saves 62.5%) under assumed costs
skip=0 / crop=0.25 / full=1.0. Crop cost is assumed, not measured.

Stress (`stress.txt`, 60 screens each, keep-10% recall):
no decoys → saliency 91.5%, score 100%, diverse 94.5%;
many decoys (120) → saliency 0.1%, score 4.4%, diverse 10.5%;
all low-contrast → 13.9% / 42.7% / 28.1%;
dense UI (40 elements) → 20.6% / 33.2% / 29.1%.

## Plug-in

`plugin.py`: `decide(Signals) -> skip|crop|full`,
`prune(tokens, keep_ratio) -> kept`. Adaptive rule from the numbers
above: diverse/structured only at keep ≤7% (where it won), score
top-k above that (where diversity was a tax). Real wiring still needs:
a real patch encoder producing tokens+features, real tree/text signal
extraction, and a crop→full retry when a crop fails to resolve.

## Critique (legendary, i.e. unsparing)

1. **The headline win is partly manufactured.** We invented decoys that
   max out saliency, then beat saliency. With no decoys, saliency
   already recalls 91.5% at keep-10%. Real screens sit somewhere
   between; this toy cannot say where.
2. **Diverse/structured mostly loses.** It wins only at keep-5%
   (19.6% vs 8.2%) and loses badly at keep-10% (34.9% vs 51.9%):
   floors/caps spend budget on quiet cells whether or not anything
   matters there. It is insurance for extreme budgets, not a default.
   Even its best case recalls only ~1 in 5 important tokens — at 5%
   keep, this eye is nearly blind; do not ship that ratio for grounding.
3. **Under decoy flood everything collapses** (best 10.5% recall).
   A photo-heavy page, video, or game canvas breaks the score's
   assumptions. There is no semantic understanding here at all —
   "text-like" is a contrast/edge curve, easily fooled both ways.
4. **Token recall ≠ element recall ≠ task success.** Keeping half the
   patches of every label may ground nothing; keeping all patches of
   the one target button may be enough. Element-level and task-level
   denominators were not measured and are the ones that matter.
5. **The distillation proxy is circular.** "Teacher mass" is softmax
   over our own score, so preserving it rewards agreeing with
   ourselves. Real distillation needs a real teacher and a real loss;
   none exists here. Mass (29%) vs importance recall (52%) diverging
   is the tell.
6. **Gate ground truth is self-authored.** The same hand wrote the
   scenarios and the thresholds, and classes are separable by
   construction — 0 under-looks is an artifact, not safety evidence.
   Unmodelled: stale tree (element moved/occluded/modal), wrong
   coordinates with high confidence, crop-fails-then-full retry cost,
   signal extraction errors. A real gate must be tuned on logged
   failures, with under-look priced far above over-look.
7. **Latency/size are toy-scale.** Python loops over 1,536 tokens,
   8-dim vectors, no encoder, no attention, no KV cache. The 4×
   selection cost of diverse mode could matter on-device; the
   quadratic attention saving is unmeasured arithmetic.
8. **Thresholds are hand-set, not learned**, and brittle at boundaries
   (risk 0.79 vs 0.80 flips behaviour). No calibration, no uncertainty.
9. **No temporal coherence**: novelty is a random number here; a real
   eye must handle scrolling, animation, and flicker without either
   re-looking constantly or missing the one change that matters.

## Limits / what would make it real

Real screenshots with element-level labels; a real vision encoder;
element- and task-level recall; crop retry loop; gate tuned on failure
logs; on-device latency/battery measurement. Until then: a measured
toy and a design sketch, nothing more.

## Files

- `pruner.py` — generator, scores, pruners, gate, benchmark
- `plugin.py` — adapter sketch (adaptive method choice)
- `test_pruner.py` — invariants + stress variants
- `results.json` — benchmark output (seed 7)
- `stress.txt` — stress output
