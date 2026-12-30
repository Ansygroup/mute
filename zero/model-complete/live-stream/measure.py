"""Synthetic measurements only. No network. Prints one JSON object."""
import json
import random
import statistics
import time

from zero_live_stream import (BoundedPriorityQueue, Event, Lane, LiveSession,
                              Reassembler, ResumeLog, parse_sse)


def pct(xs, q):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(q * len(xs)))]


def bench_throughput(n=200_000):
    """Encode -> parse -> reassemble, in-order."""
    rx = Reassembler(window=4096)
    t0 = time.perf_counter()
    delivered = 0
    for i in range(n):
        parsed = parse_sse(Event(i, "token", "hello world").to_sse())
        delivered += len(rx.push(parsed))
    dt = time.perf_counter() - t0
    return {"events": n, "delivered": delivered, "seconds": round(dt, 4),
            "events_per_sec": round(n / dt)}


def bench_out_of_order(trials=200, n=500, dup_frac=0.2):
    rng = random.Random(7)
    ok = 0
    total_dups = 0
    for _ in range(trials):
        events = [Event(i, "d", str(i)) for i in range(n)]
        wire = events + rng.sample(events, int(n * dup_frac))
        rng.shuffle(wire)
        rx = Reassembler(window=10000)
        out = []
        for ev in wire:
            out.extend(rx.push(ev))
        total_dups += rx.duplicates
        ok += [e.seq for e in out] == list(range(n))
    return {"trials": trials, "events_per_trial": n,
            "correct_trials": ok, "duplicates_suppressed": total_dups}


def bench_resume(trials=500, n=1000):
    """Random disconnect point each trial; resume must give exact suffix,
    and full delivery must be exactly 0..n-1 once each."""
    rng = random.Random(11)
    ok = 0
    for _ in range(trials):
        s = LiveSession(capacity=n + 10, retention=n + 10)
        for i in range(n):
            s.send("token", f"t{i}")
        cut = rng.randrange(0, n + 1)
        wire = s.queue.drain()
        for ev in wire[:cut]:
            s.delivered.extend(s.rx.push(parse_sse(ev.to_sse())))
        status, _ = s.reconnect()
        ok += status == "ok" and [e.seq for e in s.delivered] == list(range(n))
    # Eviction path: ack older than retention must demand snapshot.
    log = ResumeLog(retention=100)
    for i in range(1000):
        log.append("d", str(i))
    snap = sum(log.resume(a)[0] == "snapshot_required" for a in range(0, 900))
    return {"trials": trials, "events_per_trial": n, "correct_trials": ok,
            "snapshot_required_for_evicted_acks": f"{snap}/900"}


def bench_backpressure():
    """Flood: 10k telemetry + 1k data + 100 control + 10 interrupts into
    capacity-256 queue, no consumer. Then drain and count survivors."""
    q = BoundedPriorityQueue(capacity=256)
    seq = 0
    plan = [(Lane.TELEMETRY, 10_000), (Lane.DATA, 1_000),
            (Lane.CONTROL, 100), (Lane.INTERRUPT, 10)]
    # Interleave so lanes compete over time, interrupts arrive last (worst case).
    for lane, count in plan:
        for _ in range(count):
            q.put(Event(seq, lane.name.lower(), "", lane))
            seq += 1
    survivors = q.drain()
    by_lane = {}
    for ev in survivors:
        by_lane[ev.lane.name] = by_lane.get(ev.lane.name, 0) + 1
    return {"capacity": 256, "offered": seq,
            "survivors_by_lane": by_lane,
            "dropped_by_lane": {Lane(k).name: v
                                for k, v in sorted(q.stats.dropped_by_lane.items())},
            "first_out_lane": survivors[0].lane.name if survivors else None}


def bench_latency(n=50_000):
    """Per-event queue put+get and reassembler push latency (in-process)."""
    q = BoundedPriorityQueue(capacity=1024)
    rx = Reassembler(window=4096)
    put_get_us, push_us = [], []
    for i in range(n):
        ev = Event(i, "token", "x")
        t0 = time.perf_counter_ns()
        q.put(ev); q.get()
        put_get_us.append((time.perf_counter_ns() - t0) / 1000)
        t0 = time.perf_counter_ns()
        rx.push(ev)
        push_us.append((time.perf_counter_ns() - t0) / 1000)
    def summ(xs):
        return {"p50_us": round(statistics.median(xs), 2),
                "p95_us": round(pct(xs, 0.95), 2),
                "p99_us": round(pct(xs, 0.99), 2)}
    return {"samples": n, "queue_put_get": summ(put_get_us),
            "reassembler_push": summ(push_us)}


def bench_interrupt_latency(queued=256):
    """How many dequeues before an interrupt surfaces behind a full queue
    of data (priority lane) vs plain FIFO (modelled)."""
    q = BoundedPriorityQueue(capacity=queued + 1)
    for i in range(queued):
        q.put(Event(i, "token", "", Lane.DATA))
    q.put(Event(queued, "stop", "", Lane.INTERRUPT))
    position = [e.seq for e in q.drain()].index(queued)
    return {"queued_data_ahead": queued,
            "interrupt_dequeue_position_priority": position,
            "interrupt_dequeue_position_fifo_model": queued}


if __name__ == "__main__":
    print(json.dumps({
        "synthetic_only": True, "network": "none",
        "throughput_encode_parse_reassemble": bench_throughput(),
        "out_of_order": bench_out_of_order(),
        "resume": bench_resume(),
        "backpressure": bench_backpressure(),
        "latency_in_process": bench_latency(),
        "interrupt_lane": bench_interrupt_latency(),
    }, indent=2))
