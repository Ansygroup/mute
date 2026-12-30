"""Original synthetic live-stream session primitives for Zero.

No network I/O, no third-party code. This models the protocol logic that a
real transport (HTTP SSE, WebSocket, WebRTC data channel) would carry:
sequenced events, SSE-style framing, out-of-order reassembly, ack/resume,
bounded-queue backpressure, heartbeat liveness, and an interrupt lane.
"""
from __future__ import annotations

import json
import time
from collections import deque
from dataclasses import dataclass, field
from enum import IntEnum
from typing import Callable, Iterable, Optional


class Lane(IntEnum):
    TELEMETRY = 0
    DATA = 1
    CONTROL = 2
    INTERRUPT = 3  # highest: user barge-in / stop / cancel


@dataclass(frozen=True)
class Event:
    seq: int
    kind: str
    payload: str
    lane: Lane = Lane.DATA
    session: str = "s0"

    def to_sse(self) -> str:
        data = json.dumps(
            {"seq": self.seq, "kind": self.kind, "payload": self.payload,
             "lane": int(self.lane), "session": self.session},
            separators=(",", ":"), ensure_ascii=False)
        return f"id: {self.seq}\nevent: {self.kind}\ndata: {data}\n\n"


def parse_sse(block: str) -> Optional[Event]:
    """Parse one SSE block. Returns None for comment/heartbeat-only blocks."""
    data_lines = []
    for line in block.splitlines():
        if line.startswith(":"):
            continue
        if line.startswith("data:"):
            data_lines.append(line[5:].lstrip())
    if not data_lines:
        return None
    obj = json.loads("\n".join(data_lines))
    return Event(seq=int(obj["seq"]), kind=str(obj["kind"]),
                 payload=str(obj["payload"]), lane=Lane(int(obj["lane"])),
                 session=str(obj.get("session", "s0")))


def heartbeat_sse(now: float) -> str:
    return f": hb {now:.3f}\n\n"


class Reassembler:
    """Deliver events strictly in seq order despite out-of-order arrival.

    Window bounds memory: arrivals further than `window` ahead of the next
    expected seq are rejected (caller should request resume/snapshot).
    Duplicates (already delivered or already buffered) are counted, not
    redelivered.
    """

    def __init__(self, start_seq: int = 0, window: int = 1024):
        self.next_seq = start_seq
        self.window = window
        self._buf: dict[int, Event] = {}
        self.delivered = 0
        self.duplicates = 0
        self.rejected_too_far = 0
        self.max_buffered = 0

    def push(self, ev: Event) -> list[Event]:
        if ev.seq < self.next_seq or ev.seq in self._buf:
            self.duplicates += 1
            return []
        if ev.seq - self.next_seq > self.window:
            self.rejected_too_far += 1
            return []
        self._buf[ev.seq] = ev
        self.max_buffered = max(self.max_buffered, len(self._buf))
        out: list[Event] = []
        while self.next_seq in self._buf:
            out.append(self._buf.pop(self.next_seq))
            self.next_seq += 1
            self.delivered += 1
        return out

    @property
    def buffered(self) -> int:
        return len(self._buf)

    @property
    def last_contiguous_ack(self) -> int:
        """Highest seq such that everything <= it was delivered. -1 if none
        when start_seq==0; start_seq-1 in general."""
        return self.next_seq - 1


class ResumeLog:
    """Producer-side retained log enabling reconnect/resume from last ack.

    Retention is a bounded ring: if the client's ack fell out of the ring,
    resume is impossible and a fresh snapshot is required (explicit signal,
    never a silent gap).
    """

    def __init__(self, retention: int = 8192):
        self.retention = retention
        self._log: deque[Event] = deque()
        self.next_seq = 0
        self.evicted = 0

    def append(self, kind: str, payload: str,
               lane: Lane = Lane.DATA, session: str = "s0") -> Event:
        ev = Event(seq=self.next_seq, kind=kind, payload=payload,
                   lane=lane, session=session)
        self.next_seq += 1
        self._log.append(ev)
        while len(self._log) > self.retention:
            self._log.popleft()
            self.evicted += 1
        return ev

    @property
    def oldest_retained(self) -> Optional[int]:
        return self._log[0].seq if self._log else None

    def resume(self, last_ack: int) -> tuple[str, list[Event]]:
        """Return ('ok', events with seq>last_ack) or ('snapshot_required', [])."""
        if last_ack >= self.next_seq - 1:
            return ("ok", [])
        oldest = self.oldest_retained
        if oldest is None or last_ack + 1 < oldest:
            return ("snapshot_required", [])
        return ("ok", [e for e in self._log if e.seq > last_ack])


@dataclass
class DropStats:
    dropped_by_lane: dict[int, int] = field(default_factory=dict)
    enqueued: int = 0
    dequeued: int = 0

    def note_drop(self, lane: Lane) -> None:
        self.dropped_by_lane[int(lane)] = self.dropped_by_lane.get(int(lane), 0) + 1

    @property
    def dropped_total(self) -> int:
        return sum(self.dropped_by_lane.values())


class BoundedPriorityQueue:
    """Backpressure queue with an interrupt priority lane.

    Dequeue order: INTERRUPT > CONTROL > DATA > TELEMETRY, FIFO within lane.
    When full, an incoming event evicts the oldest event of the strictly
    lowest lane present if its own lane is higher; otherwise the incoming
    event is dropped. Consequence: telemetry dies first, data next,
    interrupts are only dropped when the queue is entirely interrupts
    (then the newest interrupt is dropped and counted, never silent).
    """

    def __init__(self, capacity: int = 256):
        if capacity <= 0:
            raise ValueError("capacity must be positive")
        self.capacity = capacity
        self._lanes: dict[Lane, deque[Event]] = {lane: deque() for lane in Lane}
        self._size = 0
        self.stats = DropStats()

    def __len__(self) -> int:
        return self._size

    def put(self, ev: Event) -> bool:
        """True if queued (possibly after evicting lower-priority work)."""
        if self._size >= self.capacity:
            victim_lane = next(
                (l for l in sorted(Lane) if self._lanes[l]), None)
            if victim_lane is None or ev.lane <= victim_lane:
                self.stats.note_drop(ev.lane)
                return False
            evicted = self._lanes[victim_lane].popleft()
            self._size -= 1
            self.stats.note_drop(evicted.lane)
        self._lanes[ev.lane].append(ev)
        self._size += 1
        self.stats.enqueued += 1
        return True

    def get(self) -> Optional[Event]:
        for lane in sorted(Lane, reverse=True):
            if self._lanes[lane]:
                self._size -= 1
                self.stats.dequeued += 1
                return self._lanes[lane].popleft()
        return None

    def drain(self) -> list[Event]:
        out = []
        while (ev := self.get()) is not None:
            out.append(ev)
        return out


class HeartbeatMonitor:
    """Liveness from heartbeat/event arrivals with an injectable clock."""

    def __init__(self, interval_s: float = 5.0, miss_limit: int = 3,
                 clock: Callable[[], float] = time.monotonic):
        self.interval_s = interval_s
        self.miss_limit = miss_limit
        self.clock = clock
        self.last_seen = clock()
        self.beats = 0

    def beat(self) -> None:
        self.last_seen = self.clock()
        self.beats += 1

    def missed(self) -> int:
        elapsed = self.clock() - self.last_seen
        return int(elapsed // self.interval_s)

    def alive(self) -> bool:
        return self.missed() < self.miss_limit

    def due_in_s(self) -> float:
        return max(0.0, self.interval_s - (self.clock() - self.last_seen))


class LiveSession:
    """Glue: producer log + outbound bounded queue + client reassembler.

    Models one direction. `send` assigns seq, retains for resume, queues
    for transport. `pump` moves queued events through SSE encode/parse
    (the wire) into the reassembler, optionally reordering/duplicating via
    a caller-supplied transform to simulate a hostile network in tests.
    """

    def __init__(self, capacity: int = 256, retention: int = 8192,
                 window: int = 1024, session: str = "s0"):
        self.log = ResumeLog(retention=retention)
        self.queue = BoundedPriorityQueue(capacity=capacity)
        self.rx = Reassembler(start_seq=0, window=window)
        self.session = session
        self.delivered: list[Event] = []

    def send(self, kind: str, payload: str, lane: Lane = Lane.DATA) -> bool:
        ev = self.log.append(kind, payload, lane=lane, session=self.session)
        return self.queue.put(ev)

    def pump(self, transform: Optional[Callable[[list[Event]], Iterable[Event]]] = None
             ) -> list[Event]:
        wire = self.queue.drain()
        # Priority dequeue can reorder seqs; the reassembler restores order.
        # Interrupts are also surfaced immediately by callers via drain order.
        if transform is not None:
            wire = list(transform(wire))
        out: list[Event] = []
        for ev in wire:
            parsed = parse_sse(ev.to_sse())
            assert parsed is not None
            out.extend(self.rx.push(parsed))
        self.delivered.extend(out)
        return out

    def reconnect(self) -> tuple[str, list[Event]]:
        """Resume from the client's last contiguous ack; replay via rx."""
        status, replay = self.log.resume(self.rx.last_contiguous_ack)
        if status != "ok":
            return (status, [])
        out: list[Event] = []
        for ev in replay:
            parsed = parse_sse(ev.to_sse())
            assert parsed is not None
            out.extend(self.rx.push(parsed))
        self.delivered.extend(out)
        return ("ok", out)
