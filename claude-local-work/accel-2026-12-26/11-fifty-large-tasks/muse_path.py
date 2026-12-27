#!/usr/bin/env python3
"""Muse-method proxy under 50-task load: coordinator, slice cards,
global pool of 8 thread workers, DAG dispatch as deps complete.
Not the Muse product; no LLM/API called."""
import json, sys, threading, time
from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED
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
    rounds = data["work_rounds"]
    started = time.perf_counter()
    def now(): return time.perf_counter() - started

    tasks = {t["id"]: t for t in data["tasks"]}
    state = {tid: {"remaining_deps": len(t["deps"]), "partials": {},
                   "ready_s": None, "started_s": None, "finished_s": None,
                   "card_bytes": 0, "summary_bytes": 0, "slices": 0,
                   "slice_wait_s": 0.0, "slice_busy_s": 0.0}
             for tid, t in tasks.items()}
    dependents = {tid: [] for tid in tasks}
    for t in data["tasks"]:
        for d in t["deps"]:
            dependents[d].append(t["id"])

    lock = threading.Lock()
    conc = {"cur": 0, "max": 0, "busy_s": 0.0}
    queue = {"max_ready_slices": 0, "submitted": 0, "started": 0}

    def run_slice(tid, idx, part, submitted_s):
        t_start = now()
        with lock:
            conc["cur"] += 1
            conc["max"] = max(conc["max"], conc["cur"])
            queue["started"] += 1
            st = state[tid]
            st["slice_wait_s"] += t_start - submitted_s
            if st["started_s"] is None:
                st["started_s"] = t_start
        partial = process_slice(tasks[tid], part, rounds)
        t_end = now()
        with lock:
            conc["cur"] -= 1
            conc["busy_s"] += t_end - t_start
            state[tid]["slice_busy_s"] += t_end - t_start
        return tid, idx, partial

    results = {}
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futures = {}
        def dispatch(tid):
            t = tasks[tid]; st = state[tid]
            st["ready_s"] = now()
            parts = chunks(t["records"], SLICES)
            st["slices"] = len(parts)
            cards = [{"goal": t["title"], "slice": i,
                      "records_ref": f"{tid}[{p[0]['id']}..{p[-1]['id']}]",
                      "deps": t["deps"],
                      "constraints": ["synthetic only", "no booking/payment/publish/account",
                                      "evidence required"],
                      "evidence": t["evidence"], "schema": "id,g,x,y,z,w,f,t"}
                     for i, p in enumerate(parts)]
            st["card_bytes"] = sum(len(canonical_bytes(c)) for c in cards)
            for i, part in enumerate(parts):
                fut = pool.submit(run_slice, tid, i, part, now())
                futures[fut] = tid
                queue["submitted"] += 1
            queue["max_ready_slices"] = max(
                queue["max_ready_slices"], queue["submitted"] - queue["started"])
        for tid, t in tasks.items():
            if not t["deps"]:
                dispatch(tid)
        while futures:
            done, _ = wait(list(futures), return_when=FIRST_COMPLETED)
            for fut in done:
                tid, idx, partial = fut.result()
                del futures[fut]
                st = state[tid]
                st["partials"][idx] = partial
                if len(st["partials"]) == st["slices"]:
                    partials = [st["partials"][i] for i in range(st["slices"])]
                    summaries = [{"slice": i, "total": p["total"],
                                  "eligible": p["eligible"], "gated": p["gated"],
                                  "defects": p["defects"],
                                  "digest": digest({"top": p["candidates"][:5],
                                                    "groups": len(p["groups"])})}
                                 for i, p in enumerate(partials)]
                    st["summary_bytes"] = sum(len(canonical_bytes(s)) for s in summaries)
                    result = merge_partials(tasks[tid], partials)
                    result["digest"] = digest(result)
                    st["finished_s"] = now()
                    results[tid] = result
                    for dep in dependents[tid]:
                        state[dep]["remaining_deps"] -= 1
                        if state[dep]["remaining_deps"] == 0:
                            dispatch(dep)
            queue["max_ready_slices"] = max(
                queue["max_ready_slices"], queue["submitted"] - queue["started"])

    elapsed = now()
    task_out = []
    for t in data["tasks"]:
        st = state[t["id"]]
        task_out.append({
            "task": t["id"], "goal": t["goal"], "stage": t["stage"],
            "deps": t["deps"], "slices": st["slices"], "workers_cap": WORKERS,
            "ready_s": st["ready_s"], "started_s": st["started_s"],
            "finished_s": st["finished_s"],
            "queue_wait_s": st["started_s"] - st["ready_s"],
            "slice_wait_total_s": st["slice_wait_s"],
            "slice_busy_s": st["slice_busy_s"],
            "card_bytes": st["card_bytes"], "summary_bytes": st["summary_bytes"],
            "context_proxy_bytes": st["card_bytes"] + st["summary_bytes"],
            "result": results[t["id"]],
        })
    out = {
        "path": "muse_proxy", "elapsed_s": elapsed, "tasks": task_out,
        "totals": {
            "tasks": len(task_out),
            "slices": sum(t["slices"] for t in task_out),
            "context_proxy_bytes": sum(t["context_proxy_bytes"] for t in task_out),
            "success": sum(1 for t in task_out if t["result"]["eligible"] > 0),
            "max_concurrent_slices": conc["max"],
            "avg_parallelism": conc["busy_s"] / elapsed if elapsed else 0,
            "slice_busy_total_s": conc["busy_s"],
            "max_ready_queue_slices": queue["max_ready_slices"],
            "mean_task_queue_wait_s": sum(t["queue_wait_s"] for t in task_out) / len(task_out),
            "max_task_queue_wait_s": max(t["queue_wait_s"] for t in task_out),
            "mean_task_latency_s": sum(t["finished_s"] - t["ready_s"] for t in task_out) / len(task_out),
            "makespan_s": max(t["finished_s"] for t in task_out),
        },
    }
    sys.stdout.buffer.write(canonical_bytes(out) + b"\n")

if __name__ == "__main__":
    main()
