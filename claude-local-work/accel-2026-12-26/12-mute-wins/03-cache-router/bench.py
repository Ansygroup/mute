"""Synthetic before/after measurement. Local only, deterministic, offline.

Same 60 synthetic tasks through two paths:
  baseline : naive — every task = 1 big-model call, full context
             (task + ALL snippets incl. duplicates + protected verbatim).
  routed   : Router — cache -> rules -> small once / big exactly once,
             relevance-selected, capped non-protected context.

Counts are mock-model calls and UTF-8 context bytes actually handed to the
stand-ins. This is NOT a token, latency, quality, or money measurement.
"""
from __future__ import annotations

import json
from pathlib import Path

from router import Budget, MockModel, Protected, Router, Task

IRRELEVANT = (
    "garden soil watering tomatoes basil sunlight compost harvest season",
    "kitchen recipe simmer garlic onion olive pan oven seasoning taste",
    "bicycle chain gear pedal wheel brake road helmet ride cadence",
    "painting canvas pigment brush easel gallery colour stroke frame",
    "fishing river bait hook reel cast shore morning catch release",
    "knitting yarn needle stitch pattern wool scarf winter handmade",
)


def _pad(seed_text: str, target: int = 300) -> str:
    out = seed_text
    while len(out.encode()) < target:
        out += " " + seed_text
    return out[:target]


def _snippets(relevant_seed: str) -> tuple[str, ...]:
    relevant = [_pad(relevant_seed + f" detail{i}") for i in range(2)]
    irrelevant = [_pad(s) for s in IRRELEVANT]
    # Interleave so position alone cannot select the relevant ones,
    # and include one exact duplicate of a relevant snippet.
    return (irrelevant[0], relevant[0], irrelevant[1], irrelevant[2],
            relevant[1], irrelevant[3], relevant[0], irrelevant[4])


def build_tasks() -> list[Task]:
    tasks: list[Task] = []

    # 12 rule tasks (0 model calls when routed)
    for i in range(3):
        tasks.append(Task("calc", f"({i + 2} * 7) + 5"))
        tasks.append(Task("template", "Hello $name, order $oid is ready",
                          fields=(("name", f"user{i}"), ("oid", str(100 + i)))))
        tasks.append(Task("format_list", f"alpha{i}\nbeta{i}\ngamma{i}"))
        tasks.append(Task("lookup", f"key{i}",
                          table=tuple((f"key{j}", f"value{j}") for j in range(5))))

    # 8 simple unique x2 (second copy must be a cache hit)
    simple = []
    for i in range(8):
        label = ("billing", "bug", "feature", "question")[i % 4]
        simple.append(Task(
            "auto", f"classify ticket {i} {label} refund request",
            snippets=_snippets(f"{label} refund ticket classify guidance"),
            tags=("tickets",), deps=(("taxonomy", "v3"),)))
    tasks += simple + simple

    # 8 complex unique x2 (second copy must be a cache hit)
    complex_ = []
    for i in range(8):
        complex_.append(Task(
            "auto", f"judge and compare option alpha{i} versus beta{i} "
                    f"tradeoff recommend",
            snippets=_snippets(f"alpha{i} beta{i} tradeoff compare evidence"),
            tags=("decisions",), deps=(("policy", "v9"),)))
    tasks += complex_ + complex_

    # 8 more simple unique, deliberately ambiguous (no known label) so the
    # keyword rule abstains and the small-model tier is really exercised
    for i in range(8, 16):
        tasks.append(Task(
            "auto", f"classify ticket {i} miscellaneous request",
            snippets=_snippets("miscellaneous request classify guidance"),
            tags=("tickets",), deps=(("taxonomy", "v3"),)))

    # 4 complex unique + 4 protected complex (2 unique x2; protected tasks
    # bypass the cache by design, so repeats still cost one big call each —
    # the safety cost is shown, not hidden)
    for i in range(8, 12):
        tasks.append(Task(
            "auto", f"judge and compare option alpha{i} versus beta{i} "
                    f"tradeoff recommend",
            snippets=_snippets(f"alpha{i} beta{i} tradeoff compare evidence"),
            tags=("decisions",), deps=(("policy", "v9"),)))
    approval = _pad("APPROVAL verbatim: owner approved exactly this wording "
                    "and nothing else may be substituted", 520)
    for i in range(2):
        t = Task("auto", f"judge and decide release{i} tradeoff recommend",
                 snippets=_snippets(f"release{i} tradeoff decide evidence"),
                 protected=(Protected("approval", f"appr-{i}", approval),),
                 tags=("decisions",))
        tasks += [t, t]

    assert len(tasks) == 60, len(tasks)
    return tasks


def run_baseline(tasks: list[Task]) -> dict:
    big = MockModel("big")
    for task in tasks:
        parts = [f"TASK: {task.text}"]
        parts += [f"CONTEXT: {s}" for s in task.snippets]
        parts += [f"[{p.kind}:{p.label}]\n{p.text}\n[/{p.kind}]"
                  for p in task.protected]
        big("\n".join(parts))
    return {"big_calls": big.calls, "small_calls": 0,
            "total_calls": big.calls, "context_bytes": big.context_bytes}


def run_routed(tasks: list[Task]) -> dict:
    router = Router(budget=Budget(max_calls=100, max_big_calls=50,
                                  max_context_bytes=1_000_000))
    tiers: dict[str, int] = {}
    results = router.route_batch(tasks)
    for result in results:
        tiers[result.tier] = tiers.get(result.tier, 0) + 1
    # Protected verbatim check: every protected segment must appear
    # byte-for-byte in some context actually sent to the big stand-in.
    sent = "\n".join(router.big.contexts + router.small.contexts)
    protected_total = sum(len(t.protected) for t in tasks)
    protected_verbatim = sum(
        1 for t in tasks for p in t.protected if p.text in sent)
    return {
        "max_big_involvement_per_task": max(
            (1 if r.tier == "big" else 0) for r in results),
        "protected_segments": protected_total,
        "protected_verbatim_in_sent_context": protected_verbatim,
        "protected_compression_events": protected_total - protected_verbatim,
        "big_calls": router.big.calls,
        "small_calls": router.small.calls,
        "total_calls": router.big.calls + router.small.calls,
        "context_bytes": router.big.context_bytes + router.small.context_bytes,
        "big_context_bytes": router.big.context_bytes,
        "small_context_bytes": router.small.context_bytes,
        "tiers": tiers,
        "cache_hits": router.cache.hits,
        "cache_misses": router.cache.misses,
        "cache_entries": len(router.cache),
    }


def main() -> None:
    tasks = build_tasks()
    baseline = run_baseline(tasks)
    routed = run_routed(tasks)

    def reduction(before: int, after: int) -> float:
        return round(100.0 * (before - after) / before, 1) if before else 0.0

    report = {
        "tasks": len(tasks),
        "task_mix": "12 rule, 24 simple (8 duplicated), 24 complex "
                    "(8 duplicated, 4 protected repeats)",
        "baseline_naive_always_big_full_context": baseline,
        "routed_cache_rules_small_big_once": routed,
        "reduction_pct": {
            "total_calls": reduction(baseline["total_calls"],
                                     routed["total_calls"]),
            "big_calls": reduction(baseline["big_calls"],
                                   routed["big_calls"]),
            "context_bytes": reduction(baseline["context_bytes"],
                                       routed["context_bytes"]),
        },
        "thresholds": {
            "calls_le_33pct_of_baseline": {
                "value_pct": round(100.0 * routed["total_calls"]
                                   / baseline["total_calls"], 1),
                "pass": routed["total_calls"] * 100
                        <= 33 * baseline["total_calls"]},
            "context_bytes_le_33pct_of_baseline": {
                "value_pct": round(100.0 * routed["context_bytes"]
                                   / baseline["context_bytes"], 1),
                "pass": routed["context_bytes"] * 100
                        <= 33 * baseline["context_bytes"]},
            "big_at_most_once_per_task": {
                "value": routed["max_big_involvement_per_task"],
                "pass": routed["max_big_involvement_per_task"] <= 1},
            "zero_protected_compression": {
                "value": routed["protected_compression_events"],
                "pass": routed["protected_compression_events"] == 0},
        },
        "disclaimer": "Synthetic tasks, deterministic mock stand-ins. "
                      "Counts are mock calls and UTF-8 context bytes only — "
                      "not real tokens, latency, quality, or money.",
    }
    out = Path(__file__).with_name("results.json")
    out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
