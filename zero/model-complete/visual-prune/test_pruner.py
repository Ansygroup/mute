#!/usr/bin/env python3
"""Self-tests + stress variants. Synthetic only."""
import random
import statistics

from pruner import (Signals, gate, keep_diverse_structured, keep_topk,
                    make_screen, saliency_scores, scores)


def recall_at(screens_kw, ratio=0.10, seed=11, n=60):
    rng = random.Random(seed)
    out = {"saliency": [], "score_topk": [], "diverse": []}
    for _ in range(n):
        toks = make_screen(rng, **screens_kw)
        imp = {t.idx for t in toks if t.important}
        budget = max(1, int(len(toks) * ratio))
        sc, sal = scores(toks), saliency_scores(toks)
        for name, kept in (
            ("saliency", keep_topk(toks, sal, budget)),
            ("score_topk", keep_topk(toks, sc, budget)),
            ("diverse", keep_diverse_structured(toks, sc, budget)),
        ):
            assert len(kept) == budget, (name, len(kept), budget)
            assert len({t.idx for t in kept}) == budget
            out[name].append(sum(t.idx in imp for t in kept) / len(imp))
    return {k: round(statistics.mean(v), 4) for k, v in out.items()}


def main():
    # gate invariants
    assert gate(Signals(1, 1, 0, 0, 0, True, True)) == "skip"
    assert gate(Signals(1, 1, 0, 0, 0.95, True, True)) == "crop"   # risk overrides
    assert gate(Signals(0, 0, 1, 1, 0, False, False)) == "full"
    assert gate(Signals(0.9, 0.9, 0.9, 0, 0.3, False, True)) in ("crop", "full")

    print("base            keep10%:", recall_at({}))
    print("no_decoys       keep10%:", recall_at({"decoys": 0}))
    print("many_decoys     keep10%:", recall_at({"decoys": 120}))
    print("all_low_contrast keep10%:", recall_at({"low_contrast_frac": 1.0}))
    print("dense_ui        keep10%:", recall_at({"n_elements": 40}))
    print("base            keep5% :", recall_at({}, ratio=0.05))
    print("ALL TESTS PASS")


if __name__ == "__main__":
    main()
