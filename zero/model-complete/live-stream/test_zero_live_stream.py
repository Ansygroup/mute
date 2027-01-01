"""Synthetic correctness tests. Run: python3 -m unittest -v"""
import random
import unittest

from zero_live_stream import (BoundedPriorityQueue, Event, HeartbeatMonitor,
                              Lane, LiveSession, Reassembler, ResumeLog,
                              heartbeat_sse, parse_sse)


class TestFraming(unittest.TestCase):
    def test_roundtrip_unicode_and_newlines(self):
        ev = Event(7, "token", "héllo\nworld \"x\"", Lane.DATA, "s1")
        self.assertEqual(parse_sse(ev.to_sse()), ev)

    def test_heartbeat_block_parses_to_none(self):
        self.assertIsNone(parse_sse(heartbeat_sse(1.5)))


class TestReassembler(unittest.TestCase):
    def test_shuffled_with_duplicates(self):
        rng = random.Random(42)
        events = [Event(i, "d", str(i)) for i in range(500)]
        wire = events + rng.sample(events, 100)  # duplicates
        rng.shuffle(wire)
        rx = Reassembler(window=10000)
        out = []
        for ev in wire:
            out.extend(rx.push(ev))
        self.assertEqual([e.seq for e in out], list(range(500)))
        self.assertEqual(rx.duplicates, 100)
        self.assertEqual(rx.last_contiguous_ack, 499)

    def test_gap_blocks_then_fills(self):
        rx = Reassembler()
        self.assertEqual([e.seq for e in rx.push(Event(0, "d", ""))], [0])
        self.assertEqual(rx.push(Event(2, "d", "")), [])
        self.assertEqual([e.seq for e in rx.push(Event(1, "d", ""))], [1, 2])

    def test_too_far_rejected_not_buffered(self):
        rx = Reassembler(window=4)
        self.assertEqual(rx.push(Event(100, "d", "")), [])
        self.assertEqual(rx.rejected_too_far, 1)
        self.assertEqual(rx.buffered, 0)


class TestResume(unittest.TestCase):
    def test_resume_exact_suffix(self):
        log = ResumeLog(retention=1000)
        for i in range(300):
            log.append("d", str(i))
        status, replay = log.resume(123)
        self.assertEqual(status, "ok")
        self.assertEqual([e.seq for e in replay], list(range(124, 300)))

    def test_evicted_ack_requires_snapshot(self):
        log = ResumeLog(retention=10)
        for i in range(50):
            log.append("d", str(i))
        self.assertEqual(log.resume(5)[0], "snapshot_required")
        self.assertEqual(log.resume(45)[0], "ok")

    def test_up_to_date(self):
        log = ResumeLog()
        log.append("d", "x")
        self.assertEqual(log.resume(0), ("ok", []))


class TestBackpressure(unittest.TestCase):
    def test_interrupt_evicts_telemetry_and_jumps_queue(self):
        q = BoundedPriorityQueue(capacity=4)
        for i in range(4):
            q.put(Event(i, "tele", "", Lane.TELEMETRY))
        self.assertTrue(q.put(Event(99, "stop", "", Lane.INTERRUPT)))
        self.assertEqual(q.stats.dropped_by_lane, {int(Lane.TELEMETRY): 1})
        self.assertEqual(q.get().seq, 99)  # interrupt first

    def test_low_priority_dropped_when_full_of_higher(self):
        q = BoundedPriorityQueue(capacity=2)
        q.put(Event(0, "c", "", Lane.CONTROL))
        q.put(Event(1, "c", "", Lane.CONTROL))
        self.assertFalse(q.put(Event(2, "t", "", Lane.TELEMETRY)))
        self.assertEqual(q.stats.dropped_total, 1)

    def test_all_interrupt_overflow_counted(self):
        q = BoundedPriorityQueue(capacity=2)
        q.put(Event(0, "stop", "", Lane.INTERRUPT))
        q.put(Event(1, "stop", "", Lane.INTERRUPT))
        self.assertFalse(q.put(Event(2, "stop", "", Lane.INTERRUPT)))
        self.assertEqual(q.stats.dropped_by_lane, {int(Lane.INTERRUPT): 1})


class TestHeartbeat(unittest.TestCase):
    def test_miss_limit_with_fake_clock(self):
        now = [100.0]
        hb = HeartbeatMonitor(interval_s=5.0, miss_limit=3,
                              clock=lambda: now[0])
        now[0] = 114.9
        self.assertTrue(hb.alive())
        now[0] = 115.0
        self.assertFalse(hb.alive())
        hb.beat()
        self.assertTrue(hb.alive())


class TestSessionEndToEnd(unittest.TestCase):
    def test_disconnect_resume_no_loss_no_dup(self):
        s = LiveSession(capacity=10000, retention=10000)
        for i in range(200):
            s.send("token", f"t{i}")
        # deliver only first 80 on the wire, then "disconnect"
        wire = s.queue.drain()
        for ev in wire[:80]:
            s.delivered.extend(s.rx.push(parse_sse(ev.to_sse())))
        status, replayed = s.reconnect()
        self.assertEqual(status, "ok")
        self.assertEqual(len(replayed), 120)
        self.assertEqual([e.seq for e in s.delivered], list(range(200)))


if __name__ == "__main__":
    unittest.main()
