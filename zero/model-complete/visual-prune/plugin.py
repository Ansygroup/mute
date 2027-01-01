#!/usr/bin/env python3
"""Plug-in adapter sketch for Zero eye (synthetic, not wired to any real eye).

Contract:
  decide(signals) -> "skip" | "crop" | "full"
  prune(tokens, keep_ratio) -> kept tokens (adaptive method choice)

Adaptive rule learned from THIS toy's measurements (see README):
diverse/structured selection only pays at extreme budgets (<=~7% kept)
or under decoy pressure; at moderate budgets plain score-topk recalled
more important tokens, so it is the default there.
"""
from pruner import Signals, gate, keep_diverse_structured, keep_topk, scores


def decide(signals: Signals) -> str:
    return gate(signals)


def prune(tokens, keep_ratio: float = 0.10):
    if not tokens:
        return []
    if keep_ratio >= 1.0:
        return list(tokens)
    budget = max(1, int(len(tokens) * keep_ratio))
    sc = scores(tokens)
    if keep_ratio <= 0.07:
        return keep_diverse_structured(tokens, sc, budget)
    return keep_topk(tokens, sc, budget)


if __name__ == "__main__":
    from pruner import make_screen
    import random
    toks = make_screen(random.Random(3))
    for r in (0.05, 0.10, 0.25, 1.0):
        kept = prune(toks, r)
        imp = sum(1 for t in toks if t.important)
        hit = sum(1 for t in kept if t.important)
        print(f"keep_ratio={r}: kept={len(kept)}/{len(toks)} "
              f"important_recall={hit}/{imp}={hit/imp:.3f}")
    print("gate clean tree:", decide(Signals(1, 1, 0, 0, 0, True, True)))
    print("gate canvas    :", decide(Signals(0, 0.2, 0.6, 0.5, 0, False, False)))
    print("gate high risk :", decide(Signals(1, 1, 0, 0, 0.95, True, True)))
