# Zero live-stream session skill (piece 4/7) — synthetic, original

Original protocol logic, stdlib-only Python, **no network I/O**. Idea-level
inspiration only (live web session); no copied code, assets, or text.

## What it is

- `zero_live_stream.py`
  - `Event.to_sse()` / `parse_sse()` — SSE-style framing (`id`/`event`/`data`,
    JSON payload, comment heartbeats). Unicode/newline-safe via JSON.
  - `Reassembler` — strict in-order delivery from out-of-order arrivals,
    duplicate suppression, bounded window (too-far arrivals rejected, not
    buffered), `last_contiguous_ack`.
  - `ResumeLog` — producer-side bounded retention ring; `resume(last_ack)`
    returns the exact suffix `seq > last_ack`, or explicit
    `snapshot_required` if the ack was evicted. Never a silent gap.
  - `BoundedPriorityQueue` — backpressure. Lanes
    INTERRUPT > CONTROL > DATA > TELEMETRY, FIFO within lane. When full, a
    higher-lane arrival evicts the oldest lowest-lane event; otherwise the
    arrival is dropped. Every drop is counted by lane. Interrupts are only
    dropped when the queue is entirely interrupts (counted, not silent).
  - `HeartbeatMonitor` — injectable clock, miss-limit liveness.
  - `LiveSession` — glue: send (seq + retain + queue) → pump (SSE wire →
    reassembler) → reconnect (resume from last contiguous ack).
- `test_zero_live_stream.py` — 13 unittest cases.
- `measure.py` — synthetic measurements, prints JSON.

Run: `python3 -m unittest -v && python3 measure.py`

## Measured (synthetic, in-process, Python 3.12.3, Linux x86_64, 2 runs)

| Metric | Result |
|---|---|
| Encode→parse→reassemble throughput | 62,433–74,769 events/sec (200,000 events, all delivered) |
| Out-of-order correctness | 200/200 trials (500 events, fully shuffled, +20% duplicates; 20,000 duplicates suppressed) |
| Resume correctness | 500/500 trials (1,000 events, random disconnect point; exact 0..999, no loss/dup) |
| Evicted-ack handling | 899/900 acks older than retention → `snapshot_required` (the 900th, ack=899, is exactly at the retention edge and resumes OK) |
| Backpressure flood | Offered 11,110 into capacity 256 (10,000 telemetry, 1,000 data, 100 control, 10 interrupt, interrupts last): survivors = 10/10 interrupt, 100/100 control, 146 data, 0 telemetry; drops counted: 10,000 telemetry + 854 data |
| Queue put+get latency | p50 ~1.9–2.0 µs, p95 ~2.8–3.2 µs, p99 ~3.7 µs (50k samples) |
| Reassembler push latency | p50 ~0.8 µs, p95 ~1.2–1.4 µs, p99 ~3.2–3.4 µs |
| Interrupt lane | Interrupt behind 256 queued data events dequeues at position 0 (FIFO model: 256) |

These numbers measure protocol logic only. They say nothing about network,
codec, model, or device latency.

## Critique vs the legendary realtime bar

What this proves: the *session semantics* a legendary realtime Zero needs —
no lost/duplicated tokens across reconnects, barge-in that cannot be stuck
behind a token flood, bounded memory under a slow consumer, and explicit
(not silent) failure when resume is impossible. Denominators above are full
trial counts, not samples.

What it does **not** prove / blockers:

1. **No real transport.** No sockets, HTTP server, TLS, auth, or framing on a
   wire. Real network/WebRTC is missing in Blood (per brief) and absent here;
   jitter, packet loss, NAT, congestion, and mobile radio behaviour are
   unmeasured. SSE is also one-way — uplink (mic, interrupt) needs a second
   channel or WebSocket/WebRTC data channel.
2. **TLS unaudited.** Nothing here encrypts or authenticates; session ids are
   plain strings, resume tokens are just an ack number — anyone holding one
   could replay a session. Needs authenticated, expiring resume tokens bound
   to the user/device before any real use.
3. **No media.** No audio/video codecs, echo cancellation, VAD, or clock sync;
   the realtime feel (sub-300 ms mouth-to-ear) lives there, not here.
4. **Single-process, single-session.** No concurrency, persistence across
   process restart (retention ring is in RAM), multi-device fan-out, or
   exactly-once side effects for tool calls replayed after resume.
5. **Python speed ceiling.** ~65–75k events/sec is ample for token/control
   streams, irrelevant for media frames; a Rust/Go transport would be needed
   if this ever carried high-rate sensor/screen data.
6. **Priority vs ordering tension.** Priority dequeue reorders seqs; the
   reassembler restores order for DATA, but an INTERRUPT that must act
   *before* earlier data is applied needs a separate immediate path in the
   consumer — modelled here only as dequeue position, not applied semantics.

## Plug-in to Zero

- Producer side (big Zero / Mute host): one `LiveSession` per device session;
  model tokens, tool events, and control messages via `send(kind, payload,
  lane)`; telemetry on `Lane.TELEMETRY`, user barge-in/stop on
  `Lane.INTERRUPT`.
- Transport adapter (to build): drain `queue` → SSE/WebSocket frames;
  heartbeat every `interval_s`; on reconnect, client sends
  `last_contiguous_ack`, server calls `log.resume(ack)` and either replays or
  sends a state snapshot.
- Client side (Mute / Mute Phone): `Reassembler` feeds the UI/model context
  in order; persist `last_contiguous_ack` so resume survives app restart.
- Drop counters and `snapshot_required` rate are the health metrics to log.

## Limits

Synthetic only; no push, accounts, secrets, or money involved. Not production
code: no transport, security, persistence, or concurrency. Treat measured
latencies as in-process logic cost, never as realtime latency evidence.
