#!/usr/bin/env python3
"""Muse-method proxy: coordinator, slice cards, thread workers, summaries.
This is not the Muse product and calls no LLM/API."""
import json, sys, time
from concurrent.futures import ThreadPoolExecutor
from semantics import process_slice, merge_partials
from tasks import canonical_bytes, digest

SLICES = 12
WORKERS = 8

def chunks(records, n):
    size = (len(records) + n - 1) // n
    return [records[i:i + size] for i in range(0, len(records), size)]

def main():
    with open(sys.argv[1], "rb") as fh:
        data = json.load(fh)
    started = time.perf_counter()
    task_results = []
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        for task in data["tasks"]:
            t0 = time.perf_counter()
            parts = chunks(task["records"], SLICES)
            cards = []
            for i, part in enumerate(parts):
                card = {
                    "goal": task["title"], "slice": i, "records_ref": f"{task['id']}[{part[0]['id']}..{part[-1]['id']}]",
                    "constraints": ["synthetic only", "no booking/payment/publish/account", "evidence required"],
                    "evidence": task["evidence"], "schema": "id,g,x,y,z,w,f,t",
                }
                cards.append(card)
            card_bytes = sum(len(canonical_bytes(c)) for c in cards)
            partials = list(pool.map(lambda part: process_slice(task, part), parts))
            summaries = [{
                "slice": i, "total": p["total"], "eligible": p["eligible"],
                "gated": p["gated"], "defects": p["defects"],
                "digest": digest({"top": p["candidates"][:5], "groups": len(p["groups"])}),
            } for i, p in enumerate(partials)]
            summary_bytes = sum(len(canonical_bytes(s)) for s in summaries)
            result = merge_partials(task, partials)
            result["digest"] = digest(result)
            task_results.append({
                "task": task["id"], "elapsed_s": time.perf_counter() - t0,
                "slices": len(parts), "workers": WORKERS,
                "card_bytes": card_bytes, "summary_bytes": summary_bytes,
                "context_proxy_bytes": card_bytes + summary_bytes,
                "result": result,
            })
    out = {
        "path": "muse_proxy", "elapsed_s": time.perf_counter() - started,
        "tasks": task_results,
        "totals": {
            "slices": sum(t["slices"] for t in task_results),
            "context_proxy_bytes": sum(t["context_proxy_bytes"] for t in task_results),
            "success": sum(1 for t in task_results if t["result"]["eligible"] > 0),
        },
    }
    sys.stdout.buffer.write(canonical_bytes(out) + b"\n")

if __name__ == "__main__":
    main()
