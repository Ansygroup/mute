#!/usr/bin/env python3
"""
Original synthetic visual-token pruner + active-vision gate for Zero eye.

Ideas only (general concepts, no copied code/text):
- visual-token pruning: keep a budgeted subset of patch tokens
- distillation-flavoured scoring: preserve the "attention mass" of a
  full-token teacher with a small student subset (synthetic proxy only)
- structured pruning: keep tokens in spatial blocks/rows so the kept
  set stays hardware/attention friendly instead of scattered points
- active vision: look (full frame / crop) only when tree+text signals
  are insufficient; otherwise skip the eye entirely

Everything here is synthetic and self-contained. No real images, no
real model, no real eye. Numbers measure THIS toy, nothing else.
"""
from __future__ import annotations

import hashlib
import json
import math
import random
import statistics
import time
from dataclasses import dataclass, field

# ---------------------------------------------------------------- tokens

@dataclass
class Token:
    idx: int
    x: int
    y: int
    kind: str            # background | text | button | icon | image | decoy
    important: bool      # ground truth (synthetic, known by construction)
    contrast: float      # local contrast proxy 0..1
    edge: float          # edge / high-frequency proxy 0..1
    novelty: float       # changed since last frame 0..1
    vec: tuple           # tiny synthetic embedding


def make_screen(rng: random.Random, w: int = 48, h: int = 32,
                n_elements: int = 14, decoys: int = 40,
                low_contrast_frac: float = 0.25) -> list[Token]:
    """A synthetic 'screen': background patches + clustered UI elements.

    Important tokens are the patches of real elements (text/button/icon).
    Decoys are loud background (ads/photos) that are NOT important --
    they exist to punish pure-saliency pruning.
    """
    dim = 8
    bg_vec = tuple(rng.gauss(0, 0.08) for _ in range(dim))
    tokens: dict[tuple[int, int], Token] = {}

    def put(x, y, kind, important, contrast, edge, novelty, centre):
        if not (0 <= x < w and 0 <= y < h):
            return
        vec = tuple(c + rng.gauss(0, 0.12) for c in centre)
        tokens[(x, y)] = Token(
            idx=y * w + x, x=x, y=y, kind=kind, important=important,
            contrast=max(0.0, min(1.0, contrast)),
            edge=max(0.0, min(1.0, edge)),
            novelty=max(0.0, min(1.0, novelty)), vec=vec)

    # background first
    for y in range(h):
        for x in range(w):
            put(x, y, "background", False,
                rng.betavariate(1.2, 6), rng.betavariate(1.2, 7),
                rng.betavariate(1, 9), bg_vec)

    # loud decoys (photo/ad patches): high contrast+edge, not important
    for _ in range(decoys):
        cx, cy = rng.randrange(w), rng.randrange(h)
        centre = tuple(rng.gauss(0, 1.0) for _ in range(dim))
        for dy in range(rng.choice((1, 2))):
            for dx in range(rng.choice((2, 3))):
                put(cx + dx, cy + dy, "decoy", False,
                    rng.uniform(0.65, 1.0), rng.uniform(0.6, 1.0),
                    rng.uniform(0.2, 0.8), centre)

    # real elements: small clusters; some are low-contrast (hard case)
    for _ in range(n_elements):
        kind = rng.choice(("text", "text", "button", "icon"))
        ew = rng.choice((2, 3, 4, 6)) if kind == "text" else rng.choice((2, 3))
        eh = 1 if kind == "text" else rng.choice((1, 2))
        cx, cy = rng.randrange(max(1, w - ew)), rng.randrange(max(1, h - eh))
        hard = rng.random() < low_contrast_frac
        base_c = rng.uniform(0.08, 0.3) if hard else rng.uniform(0.45, 0.9)
        base_e = rng.uniform(0.35, 0.6) if kind == "text" else rng.uniform(0.3, 0.7)
        centre = tuple(rng.gauss(0, 0.7) for _ in range(dim))
        for dy in range(eh):
            for dx in range(ew):
                put(cx + dx, cy + dy, kind, True,
                    base_c + rng.gauss(0, 0.05), base_e + rng.gauss(0, 0.06),
                    rng.uniform(0.0, 0.5), centre)
    return [tokens[k] for k in sorted(tokens, key=lambda p: p[1] * w + p[0])]


# ---------------------------------------------------------------- scoring

def _mean_vec(tokens):
    dim = len(tokens[0].vec)
    return tuple(sum(t.vec[i] for t in tokens) / len(tokens) for i in range(dim))


def scores(tokens: list[Token]) -> dict[int, float]:
    """Proposed score. Deliberately NOT pure saliency:

    - text-likeness: high edge at modest contrast (glyph strokes) counts
      more than raw contrast, which decoys max out.
    - uniqueness: distance from the screen mean embedding.
    - novelty: changed patches matter for an agent watching a screen.
    - decoy dampener: very high contrast AND very high edge together is
      photo-like; cap its contribution instead of rewarding it linearly.
    """
    mu = _mean_vec(tokens)
    out = {}
    for t in tokens:
        uniq = math.sqrt(sum((a - b) ** 2 for a, b in zip(t.vec, mu)))
        text_like = t.edge * (1.0 - abs(t.contrast - 0.45))     # peak mid-contrast
        photo_like = max(0.0, t.contrast - 0.6) * max(0.0, t.edge - 0.55) * 2.2
        out[t.idx] = (1.15 * text_like + 0.55 * min(uniq, 1.6)
                      + 0.45 * t.novelty + 0.25 * t.contrast - photo_like)
    return out


def saliency_scores(tokens):
    return {t.idx: t.contrast + t.edge for t in tokens}


# ---------------------------------------------------------------- pruners

def keep_topk(tokens, score, budget):
    ranked = sorted(tokens, key=lambda t: score[t.idx], reverse=True)
    return ranked[:budget]


def keep_random(tokens, budget, rng):
    return rng.sample(tokens, budget)


def keep_diverse_structured(tokens, score, budget, w=48, block=4):
    """Proposed: structured + diverse selection.

    1) Split screen into block x block cells; every cell that contains
       any above-median token is guaranteed a floor share, so a small
       low-contrast element in a quiet corner cannot be starved by a
       loud photo elsewhere (spatial coverage).
    2) Remaining budget by score, but with a per-cell cap so one loud
       region cannot eat the whole budget (structured, not scattered).
    3) Neighbour completion: if a kept token's right neighbour scores
       near it, prefer completing the run (text is horizontal runs) --
       approximated here by a small bonus during greedy fill.
    """
    cells: dict[tuple[int, int], list[Token]] = {}
    for t in tokens:
        cells.setdefault((t.x // block, t.y // block), []).append(t)
    for c in cells.values():
        c.sort(key=lambda t: score[t.idx], reverse=True)

    med = statistics.median(score.values())
    active = [c for c in cells.values() if score[c[0].idx] > med]
    kept: list[Token] = []
    kept_ids: set[int] = set()

    floor = max(1, budget // max(1, len(active) * 2)) if active else 0
    for c in active:
        for t in c[:floor]:
            if len(kept) < budget and t.idx not in kept_ids:
                kept.append(t); kept_ids.add(t.idx)

    cap = max(2, math.ceil(budget / max(1, len(active))) * 2)
    per_cell: dict[tuple[int, int], int] = {}
    for t in kept:
        k = (t.x // block, t.y // block)
        per_cell[k] = per_cell.get(k, 0) + 1

    by_idx = {t.idx: t for t in tokens}
    def adj_bonus(t):
        n = by_idx.get(t.idx + 1)
        return 0.08 if (n is not None and n.idx in kept_ids) else 0.0

    pool = sorted((t for t in tokens if t.idx not in kept_ids),
                  key=lambda t: score[t.idx] + adj_bonus(t), reverse=True)
    for t in pool:
        if len(kept) >= budget:
            break
        k = (t.x // block, t.y // block)
        if per_cell.get(k, 0) >= cap:
            continue
        kept.append(t); kept_ids.add(t.idx)
        per_cell[k] = per_cell.get(k, 0) + 1
    if len(kept) < budget:  # caps left budget unused: fill by score
        for t in pool:
            if len(kept) >= budget:
                break
            if t.idx not in kept_ids:
                kept.append(t); kept_ids.add(t.idx)
    return kept


def attention_mass_preserved(tokens, kept, score):
    """Distillation-flavoured proxy: fraction of the full-token teacher's
    softmax 'attention mass' that lands on kept tokens. Synthetic only --
    a real distillation loss needs a real teacher model."""
    mx = max(score.values())
    total = sum(math.exp(score[t.idx] - mx) for t in tokens)
    got = sum(math.exp(score[t.idx] - mx) for t in kept)
    return got / total if total else 0.0


# ---------------------------------------------------------------- gate

@dataclass
class Signals:
    tree_coverage: float    # fraction of interactive elements in a11y/DOM tree
    text_confidence: float  # OCR/tree text confidence 0..1
    ambiguity: float        # >1 candidate matches the target / unclear state
    novelty: float          # screen changed since last look 0..1
    risk: float             # action risk (payment/delete=high) 0..1
    target_found: bool      # tree already pinpoints the target
    region_hint: bool       # we know roughly where to look


def gate(s: Signals) -> str:
    """Active-vision gate: skip | crop | full.

    Rule shape (original, hand-set thresholds -- NOT learned):
    vision is a cost we pay only when tree+text cannot carry the step,
    or when risk forces a visual confirmation regardless.
    """
    insufficiency = (0.40 * (1 - s.tree_coverage)
                     + 0.25 * (1 - s.text_confidence)
                     + 0.20 * s.ambiguity
                     + 0.15 * s.novelty)
    if s.risk >= 0.8:                      # high-risk: always confirm visually
        return "crop" if (s.target_found and s.region_hint) else "full"
    if s.target_found and insufficiency < 0.22 and s.risk < 0.5:
        return "skip"
    if insufficiency < 0.38 and s.region_hint:
        return "crop"
    if insufficiency < 0.30:
        return "crop" if s.region_hint else "full"
    return "full"


def make_scenarios(rng: random.Random, n: int = 600):
    """Synthetic steps with ground truth: was vision actually needed?"""
    out = []
    for _ in range(n):
        kind = rng.choices(
            ("clean_tree", "sparse_tree", "canvas_app", "ambiguous",
             "changed_screen", "high_risk"),
            weights=(35, 20, 15, 12, 10, 8))[0]
        if kind == "clean_tree":
            s = Signals(rng.uniform(.9, 1), rng.uniform(.9, 1), rng.uniform(0, .15),
                        rng.uniform(0, .3), rng.uniform(0, .4), True, True)
            need = "skip"
        elif kind == "sparse_tree":
            s = Signals(rng.uniform(.35, .65), rng.uniform(.5, .8), rng.uniform(.1, .4),
                        rng.uniform(0, .4), rng.uniform(0, .4),
                        rng.random() < .5, rng.random() < .7)
            need = "crop" if s.region_hint else "full"
        elif kind == "canvas_app":
            s = Signals(rng.uniform(0, .15), rng.uniform(.1, .4), rng.uniform(.3, .7),
                        rng.uniform(.2, .7), rng.uniform(0, .5), False, False)
            need = "full"
        elif kind == "ambiguous":
            s = Signals(rng.uniform(.7, .95), rng.uniform(.6, .9), rng.uniform(.65, 1),
                        rng.uniform(0, .3), rng.uniform(.2, .6), False, True)
            need = "crop"
        elif kind == "changed_screen":
            s = Signals(rng.uniform(.6, .9), rng.uniform(.6, .9), rng.uniform(.1, .4),
                        rng.uniform(.75, 1), rng.uniform(0, .4),
                        rng.random() < .6, True)
            need = "crop"
        else:  # high_risk
            s = Signals(rng.uniform(.8, 1), rng.uniform(.85, 1), rng.uniform(0, .2),
                        rng.uniform(0, .3), rng.uniform(.85, 1), True, True)
            need = "crop"  # visual confirmation of the pinpointed target
        out.append((kind, s, need))
    return out


# ---------------------------------------------------------------- bench

COST = {"skip": 0.0, "crop": 0.25, "full": 1.0}  # relative vision cost units

def bench(seed: int = 7, screens: int = 120) -> dict:
    rng = random.Random(seed)
    ratios = (0.05, 0.10, 0.25, 0.50)
    methods = ("random", "saliency_topk", "proposed_score_topk",
               "proposed_diverse_structured")
    agg = {m: {r: {"recall": [], "prec": [], "mass": []} for r in ratios}
           for m in methods}
    imp_total, tok_total, lat = 0, 0, {m: [] for m in methods}

    for _ in range(screens):
        toks = make_screen(rng)
        important = {t.idx for t in toks if t.important}
        imp_total += len(important); tok_total += len(toks)
        sc, sal = scores(toks), saliency_scores(toks)
        for r in ratios:
            budget = max(1, int(len(toks) * r))
            for m in methods:
                t0 = time.perf_counter()
                if m == "random":
                    kept = keep_random(toks, budget, rng)
                elif m == "saliency_topk":
                    kept = keep_topk(toks, sal, budget)
                elif m == "proposed_score_topk":
                    kept = keep_topk(toks, sc, budget)
                else:
                    kept = keep_diverse_structured(toks, sc, budget)
                lat[m].append((time.perf_counter() - t0) * 1000)
                hit = sum(1 for t in kept if t.idx in important)
                agg[m][r]["recall"].append(hit / len(important))
                agg[m][r]["prec"].append(hit / len(kept))
                agg[m][r]["mass"].append(attention_mass_preserved(toks, kept, sc))

    # gate bench
    scen = make_scenarios(random.Random(seed + 1))
    confusion: dict[str, dict[str, int]] = {}
    exact = under = over = 0
    cost_gate = cost_always_full = 0.0
    rank = {"skip": 0, "crop": 1, "full": 2}
    for kind, s, need in scen:
        got = gate(s)
        confusion.setdefault(need, {}).setdefault(got, 0)
        confusion[need][got] += 1
        exact += got == need
        under += rank[got] < rank[need]   # looked too little: dangerous
        over += rank[got] > rank[need]    # looked too much: wasteful
        cost_gate += COST[got]; cost_always_full += COST["full"]

    # token payload size proxy: 8 float16 dims + 4B position/kind per token
    bytes_per_token = 8 * 2 + 4
    return {
        "seed": seed, "screens": screens,
        "tokens_per_screen": tok_total // screens,
        "important_per_screen_mean": round(imp_total / screens, 1),
        "important_frac": round(imp_total / tok_total, 4),
        "bytes_per_token_proxy": bytes_per_token,
        "full_payload_bytes": (tok_total // screens) * bytes_per_token,
        "pruning": {
            m: {f"keep_{int(r*100)}pct": {
                "recall_important_mean": round(statistics.mean(agg[m][r]["recall"]), 4),
                "precision_mean": round(statistics.mean(agg[m][r]["prec"]), 4),
                "teacher_mass_preserved_mean": round(statistics.mean(agg[m][r]["mass"]), 4),
                "payload_bytes": int((tok_total // screens) * r) * bytes_per_token,
            } for r in ratios} for m in methods},
        "pruner_latency_ms_per_screen_mean": {
            m: round(statistics.mean(lat[m]), 3) for m in methods},
        "gate": {
            "scenarios": len(scen), "exact_match": exact,
            "exact_rate": round(exact / len(scen), 4),
            "under_look_dangerous": under, "over_look_wasteful": over,
            "confusion_need_vs_got": confusion,
            "vision_cost_vs_always_full": round(cost_gate / cost_always_full, 4),
            "vision_cost_saved_frac": round(1 - cost_gate / cost_always_full, 4),
        },
    }


if __name__ == "__main__":
    print(json.dumps(bench(), indent=2, ensure_ascii=False))
