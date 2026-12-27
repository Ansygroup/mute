"""Synthetic tests for device_live + remote_channel. No device, no
screen capture, no network, no real data."""

import hashlib
import unittest

from device_live import (DeviceLiveSession, GateKind, MaskCategory, Region,
                         RuleError, State, Surface, choose_quality)
from remote_channel import (CommandReceiver, Envelope, Outbox, ResultInbox,
                            describe_result, make_file_package, reassemble)


def live_session(surface=Surface.WHATSAPP, recording=False):
    s = DeviceLiveSession()
    s.request_session(surface)
    s.grant_consent([Surface.WHITE_PAGE, Surface.WHATSAPP], ttl_ticks=100,
                    recording_allowed=recording)
    return s


class ConsentAndIndicator(unittest.TestCase):
    def test_no_live_without_consent(self):
        s = DeviceLiveSession()
        self.assertFalse(s.indicator_visible)
        self.assertFalse(s.mute_may_act)
        with self.assertRaises(RuleError):
            s.queue_mute_action("click")
        s.request_session(Surface.WHITE_PAGE)
        self.assertTrue(s.indicator_visible)  # request itself is visible
        self.assertFalse(s.mute_may_act)
        s.deny_consent()
        self.assertEqual(s.state, State.STOPPED)
        self.assertFalse(s.indicator_visible)

    def test_consent_must_cover_surface_and_expires(self):
        s = DeviceLiveSession()
        s.request_session(Surface.WHATSAPP)
        with self.assertRaises(RuleError):
            s.grant_consent([Surface.WHITE_PAGE], ttl_ticks=10)
        s.grant_consent([Surface.WHATSAPP], ttl_ticks=5)
        self.assertTrue(s.mute_may_act)
        s.tick(5)
        self.assertEqual(s.state, State.STOPPED)
        self.assertFalse(s.indicator_visible)

    def test_whatsapp_surface_needs_its_own_scope(self):
        s = DeviceLiveSession()
        s.request_session(Surface.WHITE_PAGE)
        s.grant_consent([Surface.WHITE_PAGE], ttl_ticks=50)
        with self.assertRaises(RuleError):
            s.switch_surface(Surface.WHATSAPP)


class TakeControl(unittest.TestCase):
    def test_take_control_freezes_and_drops_queue(self):
        s = live_session()
        s.queue_mute_action("open-app")
        s.queue_mute_action("click")
        s.take_control("user")
        self.assertEqual(s.state, State.LIVE_USER)
        self.assertEqual(s.pending_actions, [])
        self.assertTrue(s.indicator_visible)
        with self.assertRaises(RuleError):
            s.queue_mute_action("click")
        with self.assertRaises(RuleError):
            s.type_text("hello")

    def test_only_user_takes_and_gives_back(self):
        s = live_session()
        with self.assertRaises(RuleError):
            s.take_control("mute")
        s.take_control("user")
        with self.assertRaises(RuleError):
            s.give_back("mute")          # no self-resume
        s.tick(10)                        # no timeout auto-resume either
        self.assertEqual(s.state, State.LIVE_USER)
        s.give_back("user")
        self.assertTrue(s.mute_may_act)

    def test_stop_immediate_from_any_state(self):
        for setup in ("live", "user", "gate", "privacy", "disconnected"):
            s = live_session()
            if setup == "user":
                s.take_control("user")
            elif setup == "gate":
                s.hit_gate(GateKind.PAYMENT)
            elif setup == "privacy":
                s.privacy_pause()
            elif setup == "disconnected":
                s.on_disconnect()
            s.stop("user")
            self.assertEqual(s.state, State.STOPPED, setup)
            self.assertFalse(s.indicator_visible, setup)
            self.assertFalse(s.mute_may_act, setup)


class PrivacyMasking(unittest.TestCase):
    def test_masked_regions_withheld(self):
        s = live_session()
        s.add_mask(Region(0, 0, 200, 60, MaskCategory.NOTIFICATION))
        s.add_mask(Region(300, 100, 200, 400, MaskCategory.OTHER_CHAT))
        frame = [Region(10, 10, 50, 20), Region(320, 150, 80, 30),
                 Region(600, 600, 100, 100)]
        self.assertEqual(s.visible_regions(frame), [frame[2]])
        self.assertTrue(s.is_masked(10, 10))
        self.assertFalse(s.is_masked(650, 650))

    def test_sensitive_field_auto_masked_and_never_echoed(self):
        s = live_session()
        info = s.describe_field("password", Region(100, 200, 220, 40))
        self.assertTrue(info["masked"])
        self.assertIsNone(info["content"])
        self.assertTrue(s.is_masked(150, 220))
        out = s.type_text("synthetic-secret", field_type="password")
        self.assertEqual(out["display"], "••••")
        self.assertNotIn("synthetic-secret", str(s.audit))
        cur = s.set_cursor(150, 220)
        self.assertTrue(cur["visible"])
        self.assertIsNone(cur["x"])  # position inside mask not reported


class Gates(unittest.TestCase):
    def test_each_gate_freezes_until_user_resolves(self):
        for kind in GateKind:
            s = live_session()
            s.queue_mute_action("next")
            s.hit_gate(kind)
            self.assertEqual(s.state, State.GATE_PAUSED, kind)
            self.assertEqual(s.pending_actions, [], kind)
            self.assertFalse(s.mute_may_act, kind)
            with self.assertRaises(RuleError):
                s.resolve_gate("mute", approved=True)
            s.resolve_gate("user", approved=False)
            self.assertEqual(s.state, State.LIVE_USER, kind)

    def test_gate_approval_is_per_occurrence(self):
        s = live_session()
        s.hit_gate(GateKind.PUBLISH)
        s.resolve_gate("user", approved=True)
        self.assertTrue(s.mute_may_act)
        s.hit_gate(GateKind.PUBLISH)   # next publish gates again
        self.assertEqual(s.state, State.GATE_PAUSED)


class Recording(unittest.TestCase):
    def test_off_by_default_and_consent_bound(self):
        s = live_session(recording=False)
        self.assertFalse(s.recording)
        with self.assertRaises(RuleError):
            s.start_recording("user")
        s2 = live_session(recording=True)
        with self.assertRaises(RuleError):
            s2.start_recording("mute")
        rec = s2.start_recording("user")
        s2.stop_recording("user")
        s2.delete_recording("user", rec)
        self.assertEqual(s2.recordings, [])


class DisconnectReconnect(unittest.TestCase):
    def test_disconnect_freezes_reconnect_needs_explicit_resume(self):
        s = live_session()
        s.queue_mute_action("click")
        self.assertTrue(s.on_disconnect())
        self.assertEqual(s.state, State.DISCONNECTED_FROZEN)
        self.assertEqual(s.pending_actions, [])
        self.assertTrue(s.indicator_visible)  # still shown on laptop
        with self.assertRaises(RuleError):
            s.resume_after_reconnect("user")   # still disconnected
        snap = s.on_reconnect("user")
        self.assertEqual(snap["state"], "disconnected_frozen")
        self.assertFalse(s.mute_may_act)       # no auto-resume
        s.resume_after_reconnect("user")
        self.assertTrue(s.mute_may_act)

    def test_stale_heartbeat_freezes(self):
        s = live_session()
        s.heartbeat()
        s.tick(30)
        self.assertTrue(s.check_heartbeat(timeout_ticks=10))
        self.assertEqual(s.state, State.DISCONNECTED_FROZEN)

    def test_take_control_after_reconnect_instead_of_resume(self):
        s = live_session()
        s.on_disconnect()
        s.on_reconnect("user")
        s.take_control("user")
        self.assertEqual(s.state, State.LIVE_USER)


class Quality(unittest.TestCase):
    def test_adaptive_degradation(self):
        self.assertEqual(choose_quality(80, 8000).mode, "full")
        self.assertEqual(choose_quality(250, 2000).mode, "balanced")
        self.assertEqual(choose_quality(600, 700).mode, "low")
        self.assertEqual(choose_quality(2000, 100).mode, "snapshots")

    def test_whatsapp_capped_lower(self):
        q = choose_quality(80, 8000, Surface.WHATSAPP)
        self.assertLessEqual(q.fps, 5)
        self.assertEqual(choose_quality(900, 300, Surface.WHATSAPP).mode,
                         "snapshots")


def env(seq, kind, payload=None, sender="ansy", chat="1to1",
        msg_id=None, expires=1000):
    return Envelope(msg_id=msg_id or f"phone-{seq}", seq=seq,
                    sender=sender, chat_kind=chat, kind=kind,
                    payload=payload or {}, created_tick=0,
                    expires_tick=expires)


class RemoteChannel(unittest.TestCase):
    def setUp(self):
        self.session = DeviceLiveSession()
        self.rx = CommandReceiver(owner_id="ansy", session=self.session)

    def test_only_owner_1to1_allowlisted(self):
        self.assertEqual(self.rx.receive(
            env(1, "status", sender="someone-else"))["reason"], "not_owner")
        self.assertEqual(self.rx.receive(
            env(1, "status", chat="group"))["reason"], "not_1to1")
        self.assertEqual(self.rx.receive(
            env(1, "run_shell"))["reason"], "unknown_command")

    def test_expired_command_refused(self):
        self.rx.now = 50
        r = self.rx.receive(env(1, "status", expires=10))
        self.assertEqual(r["reason"], "expired")
        self.assertEqual(self.rx.executed, [])

    def test_duplicate_delivery_never_reexecutes(self):
        self.rx.receive(env(1, "request_live", {"surface": "whatsapp"}))
        grant = env(2, "grant_consent",
                    {"surfaces": ["whatsapp"], "ttl_ticks": 100})
        first = self.rx.receive(grant)
        again = self.rx.receive(grant)   # ack lost, resent on reconnect
        self.assertEqual(first["status"], "ok")
        self.assertTrue(again["duplicate"])
        self.assertEqual(self.rx.executed,
                         ["request_live", "grant_consent"])
        self.assertEqual(self.session.state, State.LIVE_MUTE)

    def test_out_of_order_buffered_then_in_order(self):
        r = self.rx.receive(env(2, "status"))
        self.assertEqual(r["status"], "buffered")
        self.rx.receive(env(1, "request_live", {"surface": "whatsapp"}))
        self.assertEqual(self.rx.executed, ["request_live", "status"])

    def test_full_remote_flow_take_control_and_stop(self):
        self.rx.receive(env(1, "request_live", {"surface": "whatsapp"}))
        self.rx.receive(env(2, "grant_consent",
                            {"surfaces": ["whatsapp"], "ttl_ticks": 100}))
        self.session.queue_mute_action("click")
        self.rx.receive(env(3, "take_control"))
        self.assertEqual(self.session.state, State.LIVE_USER)
        self.assertEqual(self.session.pending_actions, [])
        self.rx.receive(env(4, "give_back"))
        self.assertTrue(self.session.mute_may_act)
        self.rx.receive(env(5, "stop"))
        self.assertEqual(self.session.state, State.STOPPED)


class OfflineOutboxAndFiles(unittest.TestCase):
    def test_offline_queue_flush_in_order_no_duplicates(self):
        outbox, inbox = Outbox(), ResultInbox()
        for i in range(3):
            outbox.enqueue("result", {"n": i}, now=0)
        # Link down: nothing acked, everything stays queued.
        self.assertEqual(outbox.flush(lambda e: False),
                         {"sent": 0, "remaining": 3})
        # Reconnect: first item delivered but its ack is "lost" once,
        # so it is resent; inbox must still accept it only once.
        calls = {"n": 0}

        def flaky(e):
            calls["n"] += 1
            inbox.deliver(e)
            return calls["n"] != 1     # first ack lost
        outbox.flush(flaky)
        outbox.flush(inbox.deliver)    # resend unacked after reconnect
        self.assertEqual([e.payload["n"] for e in inbox.accepted],
                         [0, 1, 2])
        self.assertEqual(outbox.items, [])

    def test_file_package_roundtrip_and_tamper_detection(self):
        data = b"synthetic result file contents " * 40
        pkg = make_file_package("result.txt", data, chunk_size=64)
        m = pkg["manifest"]
        self.assertEqual(m["size_bytes"], len(data))
        self.assertEqual(m["sha256"], hashlib.sha256(data).hexdigest())
        received = {i: c for i, c in enumerate(pkg["chunks"])}
        self.assertEqual(reassemble(m, received), data)
        line = describe_result(m)
        self.assertIn("result.txt", line)
        self.assertIn(str(len(data)), line)
        self.assertIn(m["sha256"], line)
        bad = dict(received)
        bad[0] = b"tampered" + bad[0][8:]
        with self.assertRaises(ValueError):
            reassemble(m, bad)
        missing = dict(received)
        del missing[1]
        with self.assertRaises(ValueError):
            reassemble(m, missing)


if __name__ == "__main__":
    unittest.main()
