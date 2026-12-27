#!/usr/bin/env python3
"""Mute cost/speed/lightness measurement — local, synthetic, reproducible.

Original measurement script (no Mute repo code is imported or run).
Compares three ways of assembling worker prompts on a deterministic
synthetic load:

  A full_context   : kernel + full history + all 46 tool definitions +
                     every slice in full text, resent to every worker.
  B slice_card     : stable prefix (kernel + the 3 tools this node may use,
                     prebuilt once) + a small card per worker (one-line
                     goal, 2 excerpts of <=240 chars with slice refs,
                     reserved budget, done-condition).
  C slice_card_log : B plus a deduplicated tool-output log for the worker's
                     slice (each unique log line verbatim once, with its
                     repeat count). Repeats are dropped, nothing else.

Measured, per arm and scenario:
  - bytes and chars of the assembled prompts (exact, from the strings)
  - approximate tokens = ceil(chars / 4). This is a rough estimator,
    NOT a real tokenizer and NOT provider model_usage.
  - wall time to assemble + sha256-fingerprint all worker prompts,
    repeated; median / p95 (nearest-rank) / min / max reported.
    This is local CPU assembly time only — no model, no network.
  - peak traced memory (tracemalloc) while building one batch.

No production savings are claimed: the load is synthetic, the baseline
is a deliberate worst case (everything resent to everyone), and real
savings require before/after measurement on real tasks with the actual
model_usage record (input / cacheRead / output kept separate).

Approvals, evidence text and user text are never compressed here; arm C
only collapses exact-duplicate synthetic log lines and keeps counts.
Headroom/RTK are not invoked by this script.

Usage:  python3 measure.py            # writes results.json next to itself
"""

import hashlib
import json
import math
import platform
import random
import statistics
import sys
import time
import tracemalloc
from datetime import datetime, timezone
from pathlib import Path

SEED = 20261226
EXCERPT_CHARS = 240
TOOLS_TOTAL = 46
TOOLS_PER_NODE = 3

WORDS = (
    "slice kernel budget cache worker prompt context token budget ledger "
    "verify evidence excerpt prefix stable routing model small large check "
    "result source record update merge branch review test build deploy "
    "local remote sandbox limit quota window session history summary"
).split()

LOG_TEMPLATES = [
    "INFO worker heartbeat ok",
    "INFO cache lookup hit key=slice",
    "WARN retry scheduled attempt=2",
    "INFO tool call finished status=ok",
    "DEBUG heartbeat tick",
    "INFO queue depth nominal",
    "WARN slow response threshold near",
    "ERROR transient upstream timeout",
]


def make_text(rng: random.Random, target_chars: int) -> str:
    words = []
    length = 0
    while length < target_chars:
        w = rng.choice(WORDS)
        words.append(w)
        length += len(w) + 1
    return " ".join(words)[:target_chars]


def make_log(rng: random.Random, lines: int) -> str:
    # Skewed repeats, like real logs: first templates dominate.
    weights = [40, 25, 5, 15, 8, 4, 2, 1]
    chosen = rng.choices(LOG_TEMPLATES, weights=weights, k=lines)
    return "\n".join(chosen)


def dedup_log(log: str) -> str:
    counts: dict[str, int] = {}
    order: list[str] = []
    for line in log.split("\n"):
        if line not in counts:
            counts[line] = 0
            order.append(line)
        counts[line] += 1
    return "\n".join(f"{counts[line]}x {line}" for line in order)


def build_scenario(rng: random.Random, cfg: dict) -> dict:
    kernel = "KERNEL " + make_text(rng, cfg["kernel_chars"])
    history = "\n".join(
        f"turn {i}: " + make_text(rng, cfg["history_turn_chars"])
        for i in range(cfg["history_turns"])
    )
    tools = [
        f"tool_{i:02d}: " + make_text(rng, cfg["tool_chars"])
        for i in range(TOOLS_TOTAL)
    ]
    slices = []
    for i in range(cfg["slices"]):
        body = make_text(rng, cfg["slice_chars"])
        log = make_log(rng, cfg["log_lines_per_slice"])
        slices.append({"id": f"slice-{i:02d}", "body": body, "log": log})
    return {"kernel": kernel, "history": history, "tools": tools, "slices": slices}


def card_for(scenario: dict, worker: int) -> str:
    slices = scenario["slices"]
    mine = slices[worker % len(slices)]
    ref = slices[(worker + 1) % len(slices)]
    return (
        f"CARD worker={worker} goal=finish {mine['id']} and report evidence\n"
        f"ref {mine['id']}: {mine['body'][:EXCERPT_CHARS]}\n"
        f"ref {ref['id']}: {ref['body'][:EXCERPT_CHARS]}\n"
        "budget_reserved=4000 done_when=checker passes on source refs"
    )


def assemble_full(scenario: dict, workers: int) -> list[str]:
    parts_head = [scenario["kernel"], scenario["history"], "\n".join(scenario["tools"])]
    all_slices = "\n".join(
        f"[{s['id']}]\n{s['body']}\n{s['log']}" for s in scenario["slices"]
    )
    return [
        "\n".join(parts_head + [all_slices, f"WORKER {w}: do your part"])
        for w in range(workers)
    ]


def assemble_card(scenario: dict, workers: int, prefix: str) -> list[str]:
    return [prefix + "\n" + card_for(scenario, w) for w in range(workers)]


def assemble_card_log(scenario: dict, workers: int, prefix: str) -> list[str]:
    slices = scenario["slices"]
    out = []
    for w in range(workers):
        mine = slices[w % len(slices)]
        out.append(
            prefix + "\n" + card_for(scenario, w)
            + "\nTOOL LOG (deduped, counts kept):\n" + dedup_log(mine["log"])
        )
    return out


def fingerprint(prompts: list[str]) -> str:
    h = hashlib.sha256()
    for p in prompts:
        h.update(p.encode("utf-8"))
    return h.hexdigest()


def approx_tokens(text: str) -> int:
    return math.ceil(len(text) / 4)


def p95_nearest_rank(sorted_vals: list[float]) -> float:
    idx = math.ceil(0.95 * len(sorted_vals)) - 1
    return sorted_vals[max(0, idx)]


def time_arm(fn, iterations: int, warmup: int = 10) -> dict:
    for _ in range(warmup):
        fingerprint(fn())
    samples_ms = []
    for _ in range(iterations):
        t0 = time.perf_counter_ns()
        prompts = fn()
        fingerprint(prompts)
        samples_ms.append((time.perf_counter_ns() - t0) / 1e6)
    samples_ms.sort()
    return {
        "iterations": iterations,
        "warmup": warmup,
        "median_ms": round(statistics.median(samples_ms), 4),
        "p95_ms": round(p95_nearest_rank(samples_ms), 4),
        "min_ms": round(samples_ms[0], 4),
        "max_ms": round(samples_ms[-1], 4),
        "mean_ms": round(statistics.fmean(samples_ms), 4),
    }


def peak_memory_bytes(fn) -> int:
    tracemalloc.start()
    prompts = fn()
    fingerprint(prompts)
    _, peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    return peak


def arm_stats(prompts: list[str]) -> dict:
    total_bytes = sum(len(p.encode("utf-8")) for p in prompts)
    total_chars = sum(len(p) for p in prompts)
    return {
        "prompts": len(prompts),
        "total_bytes": total_bytes,
        "bytes_per_worker": total_bytes // len(prompts),
        "total_chars": total_chars,
        "approx_tokens_total_ceil_chars_div_4": sum(approx_tokens(p) for p in prompts),
        "batch_sha256": fingerprint(prompts),
    }


SCENARIOS = [
    {
        "name": "small",
        "workers": 4, "slices": 6, "slice_chars": 2000, "log_lines_per_slice": 60,
        "history_turns": 15, "history_turn_chars": 200,
        "kernel_chars": 800, "tool_chars": 220, "iterations": 300,
    },
    {
        "name": "medium",
        "workers": 10, "slices": 12, "slice_chars": 4000, "log_lines_per_slice": 200,
        "history_turns": 30, "history_turn_chars": 300,
        "kernel_chars": 1200, "tool_chars": 300, "iterations": 200,
    },
    {
        "name": "large",
        "workers": 20, "slices": 30, "slice_chars": 6000, "log_lines_per_slice": 500,
        "history_turns": 60, "history_turn_chars": 300,
        "kernel_chars": 1200, "tool_chars": 300, "iterations": 100,
    },
]


def main() -> int:
    results = {
        "kind": "synthetic_local_measurement",
        "seed": SEED,
        "run_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "environment": {
            "python": sys.version.split()[0],
            "platform": platform.platform(),
            "machine": platform.machine(),
        },
        "method": {
            "token_estimator": "ceil(chars/4) per prompt; rough estimator, not a tokenizer, not model_usage",
            "timing": "perf_counter_ns around assemble-all-worker-prompts + sha256 fingerprint; warmup excluded; p95 nearest-rank",
            "memory": "tracemalloc peak for one assemble+fingerprint batch",
            "prefix": "slice-card prefix (kernel + 3 node tools) prebuilt once, outside the timed loop; full-context arm rebuilds from parts each iteration",
            "baseline_note": "full context resent to every worker = deliberate worst case",
        },
        "scenarios": [],
    }

    for cfg in SCENARIOS:
        rng = random.Random(SEED + cfg["workers"])  # deterministic per scenario
        scenario = build_scenario(rng, cfg)
        workers = cfg["workers"]
        prefix = scenario["kernel"] + "\n" + "\n".join(scenario["tools"][:TOOLS_PER_NODE])

        arms = {
            "A_full_context": lambda: assemble_full(scenario, workers),
            "B_slice_card": lambda: assemble_card(scenario, workers, prefix),
            "C_slice_card_plus_dedup_log": lambda: assemble_card_log(scenario, workers, prefix),
        }

        # Correctness checks for arm C dedup: unique lines and counts preserved.
        checks = []
        for s in scenario["slices"]:
            deduped = dedup_log(s["log"])
            parsed = {}
            for line in deduped.split("\n"):
                count_str, _, text = line.partition("x ")
                parsed[text] = int(count_str)
            checks.append(
                set(parsed) == set(s["log"].split("\n"))
                and sum(parsed.values()) == len(s["log"].split("\n"))
            )
        assert all(checks), "dedup check failed"

        entry = {
            "name": cfg["name"],
            "config": {k: cfg[k] for k in cfg if k != "name"},
            "load_actual": {
                "kernel_bytes": len(scenario["kernel"].encode()),
                "history_bytes": len(scenario["history"].encode()),
                "all_46_tools_bytes": sum(len(t.encode()) for t in scenario["tools"]),
                "prefix_kernel_plus_3_tools_bytes": len(prefix.encode()),
                "slices_total_bytes": sum(
                    len(s["body"].encode()) + len(s["log"].encode())
                    for s in scenario["slices"]
                ),
                "one_slice_body_bytes": len(scenario["slices"][0]["body"].encode()),
                "one_slice_log_bytes": len(scenario["slices"][0]["log"].encode()),
            },
            "dedup_checks_passed": f"{sum(checks)}/{len(checks)}",
            "arms": {},
        }

        base = None
        for arm_name, fn in arms.items():
            stats = arm_stats(fn())
            stats["timing_batch"] = time_arm(fn, cfg["iterations"])
            stats["timing_median_ms_per_worker"] = round(
                stats["timing_batch"]["median_ms"] / workers, 4
            )
            stats["peak_traced_memory_bytes_one_batch"] = peak_memory_bytes(fn)
            if base is None:
                base = stats
            stats["vs_full_context"] = {
                "bytes_reduction_pct": round(
                    100 * (1 - stats["total_bytes"] / base["total_bytes"]), 2
                ),
                "approx_tokens_reduction_pct": round(
                    100 * (1 - stats["approx_tokens_total_ceil_chars_div_4"]
                           / base["approx_tokens_total_ceil_chars_div_4"]), 2
                ),
                "median_time_ratio_full_over_this": round(
                    base["timing_batch"]["median_ms"] / stats["timing_batch"]["median_ms"], 2
                ) if stats["timing_batch"]["median_ms"] else None,
            }
            entry["arms"][arm_name] = stats

        # Byte accounting if a provider cached the stable prefix: prefix sent
        # once + cards only. Accounting scenario only — no provider claim.
        card_prompts = assemble_card(scenario, workers, prefix)
        cards_only_bytes = sum(
            len(p.encode()) - len(prefix.encode()) - 1 for p in card_prompts
        )
        entry["prefix_cache_byte_accounting_scenario"] = {
            "note": "bytes if stable prefix were sent once and only cards resent; not a provider cache measurement",
            "prefix_bytes_once": len(prefix.encode()),
            "cards_only_total_bytes": cards_only_bytes,
            "total_bytes": len(prefix.encode()) + cards_only_bytes,
        }
        results["scenarios"].append(entry)
        print(f"[{cfg['name']}] done: workers={workers}")

    out_path = Path(__file__).resolve().parent / "results.json"
    out_path.write_text(json.dumps(results, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {out_path} ({out_path.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
