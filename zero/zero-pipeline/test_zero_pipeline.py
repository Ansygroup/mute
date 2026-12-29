#!/usr/bin/env python3
"""Synthetic tests for the Zero pipeline. Run: python3 -m unittest -v"""
import math
import unittest

from zero_pipeline import ZeroPipeline, SHARED
from zero_sync import Consent

W, H = 192, 384


def frame(blocks=()):
    """Grayscale frame; blocks = (x, y, w, h, value)."""
    buf = bytearray([40]) * (W * H)
    for x, y, w, h, v in blocks:
        for row in range(y, min(y + h, H)):
            buf[row * W + x: row * W + x + w] = bytes([v]) * w
    return bytes(buf)


BASE = frame([(10, 10, 60, 30, 120)])
CHANGED = frame([(10, 10, 60, 30, 120), (0, 150, W, 160, 220)])  # urgent
PRIVATE = [(20, 300, 80, 40)]
PRIV_CHANGED = frame([(10, 10, 60, 30, 120), (20, 300, 80, 40, 250)])


class PipelineTest(unittest.TestCase):
    def setUp(self):
        self.p = ZeroPipeline("iphone11_4gb")

    def tearDown(self):
        self.p.close()

    def seed(self, n=5):
        for i in range(n):
            self.p.remember(f"python function bug debug note {i}", tags=("code",))

    def test_ack_is_first_step(self):
        t = self.p.decide(text="fix this python bug")
        self.assertEqual([s["step"] for s in t["steps"]],
                         ["instant_ack", "vision_gate", "experts",
                          "escalation", "sync"])
        self.assertEqual(t["steps"][0]["seq"], 1)
        self.assertGreaterEqual(t["ack_latency_ms"], 0)
        self.assertEqual(t["model"], "Zero")

    def test_arabic_request(self):
        t = self.p.decide(text="صلح خطأ الكود في بايثون من فضلك")
        self.assertEqual(t["ack"]["language"], "ar")
        self.assertIn("code", t["experts"]["specialists"])
        self.assertLessEqual(len(t["experts"]["specialists"]), 2)
        self.assertEqual(t["experts"]["shared"], "core")

    def test_unchanged_screen_skips_vision(self):
        self.p.prime_screen(BASE, W, H, tree_text="home screen")
        t = self.p.decide(text="what is on screen", frame=BASE, width=W,
                          height=H, tree_text="home screen")
        self.assertFalse(t["vision"]["needed"])
        self.assertFalse(t["vision"]["provider_allowed"])

    def test_changed_non_private_screen_needs_vision(self):
        self.p.prime_screen(BASE, W, H, tree_text="list")
        t = self.p.decide(text="phone screen changed", frame=CHANGED,
                          width=W, height=H, tree_text="detail view")
        self.assertTrue(t["vision"]["needed"], t["vision"])
        self.assertTrue(t["vision"]["provider_allowed"])
        self.assertFalse(t["vision"]["must_mask_private"])

    def test_private_screen_change_no_vision_no_provider(self):
        self.p.prime_screen(BASE, W, H, tree_text="bank",
                            private_rects=PRIVATE)
        t = self.p.decide(text="phone screen", frame=PRIV_CHANGED, width=W,
                          height=H, tree_text="bank",
                          private_rects=PRIVATE)
        self.assertFalse(t["vision"]["needed"], t["vision"])
        self.assertFalse(t["vision"]["provider_allowed"])
        self.assertIn("private", t["vision"]["reason"])
        self.assertFalse(t["escalation"]["escalate_to_big_zero"])

    def test_private_rects_block_provider_even_on_public_change(self):
        self.p.prime_screen(BASE, W, H, tree_text="a", private_rects=PRIVATE)
        both = frame([(0, 150, W, 160, 220), (20, 300, 80, 40, 250)])
        t = self.p.decide(text="phone screen", frame=both, width=W, height=H,
                          tree_text="b", private_rects=PRIVATE)
        self.assertFalse(t["vision"]["provider_allowed"])
        self.assertTrue(t["vision"]["must_mask_private"] or not t["vision"]["needed"])

    def test_low_battery_degrades_experts(self):
        t = self.p.decide(text="python code bug security password audit",
                          battery_pct=8, charging=False)
        self.assertEqual(t["experts"]["specialists"], [])  # shared only
        self.assertEqual(t["experts"]["shared"], "core")
        t2 = self.p.decide(text="python code bug security password audit",
                           battery_pct=20, charging=False)
        self.assertLessEqual(len(t2["experts"]["specialists"]), 1)

    def test_offline_local_experts_no_escalation_no_sync(self):
        self.seed()
        t = self.p.decide(text="something entirely unknown zzzqqq",
                          online=False,
                          consent=Consent(True, ("aggregates", "prototypes",
                                                 "confidence")))
        self.assertFalse(t["escalation"]["escalate_to_big_zero"])
        self.assertTrue(t["escalation"]["deferred"])
        self.assertEqual(t["sync"], {"allowed": False, "bytes": 0,
                                     "reason": "offline_blocked"})
        self.assertEqual(t["experts"]["shared"], "core")  # still answers

    def test_no_consent_sync_blocked_zero_bytes(self):
        self.seed()
        for consent in (None, Consent(), {"granted": True, "scopes": []},
                        {"granted": "yes", "scopes": ["aggregates"]}):
            t = self.p.decide(text="python bug", consent=consent)
            self.assertFalse(t["sync"]["allowed"])
            self.assertEqual(t["sync"]["bytes"], 0)

    def test_consent_sync_allowed_bounded(self):
        self.seed()
        t = self.p.decide(
            text="python bug",
            consent=Consent(True, ("aggregates", "prototypes", "confidence")))
        self.assertTrue(t["sync"]["allowed"], t["sync"])
        self.assertGreater(t["sync"]["bytes"], 0)
        self.assertLessEqual(t["sync"]["bytes"], 8192)

    def test_experts_never_more_than_two_and_within_budget(self):
        t = self.p.decide(
            text="game level player media video creative design logo",
            complexity=0.95)
        self.assertLessEqual(len(t["experts"]["specialists"]), 2)
        self.assertLessEqual(t["experts"]["resident_mb"],
                             t["experts"]["ram_budget_mb"])

    def test_unknown_complex_online_escalates(self):
        t = self.p.decide(text="zzzqqq unknown", complexity=0.95, online=True)
        self.assertTrue(t["escalation"]["escalate_to_big_zero"], t["escalation"])


class AuditRegressionTest(unittest.TestCase):
    """Pipeline-boundary regressions for the 2026-12-29 audit bugs:
    they must not re-enter through decide()/construction."""

    def setUp(self):
        self.p = ZeroPipeline("iphone11_4gb")

    def tearDown(self):
        self.p.close()

    def seed(self, pipe=None, n=5):
        pipe = pipe or self.p
        for i in range(n):
            pipe.remember(f"python function bug debug note {i}",
                          tags=("code",))

    def test_invalid_battery_is_critical_not_unlimited(self):
        for bad in (math.nan, math.inf, -math.inf, True, "80", None):
            with self.subTest(battery=repr(bad)):
                pipe = ZeroPipeline("iphone11_4gb")
                try:
                    pipe.prime_screen(BASE, W, H, tree_text="home")
                    t = pipe.decide(
                        text="python code bug security password audit",
                        frame=BASE, width=W, height=H, tree_text="home",
                        battery_pct=bad)
                    self.assertEqual(t["experts"]["specialists"], [])
                    self.assertEqual(t["experts"]["shared"], "core")
                    self.assertEqual(t["experts"]["resident_mb"],
                                     SHARED["ram_mb"])
                    self.assertTrue(t["experts"]["battery_unknown"])
                    self.assertIn("battery_unknown",
                                  t["experts"]["degraded"])
                    self.assertFalse(t["vision"]["needed"])
                    self.assertEqual(t["steps"][0]["step"], "instant_ack")
                finally:
                    pipe.close()

    def test_invalid_ram_budget_falls_back_bounded(self):
        for bad in (math.nan, math.inf, -math.inf, True, "1400", 0, -1, 100):
            with self.subTest(ram=repr(bad)):
                pipe = ZeroPipeline("iphone11_4gb", ram_budget_mb=bad)
                try:
                    self.assertEqual(pipe.router.ram_budget_mb, 1400)
                    self.assertTrue(pipe.config_warnings)
                    t = pipe.decide(text="game level player media video",
                                    complexity=0.95)
                    self.assertLessEqual(t["experts"]["resident_mb"], 1400)
                    self.assertLessEqual(len(t["experts"]["specialists"]), 2)
                finally:
                    pipe.close()
        pipe = ZeroPipeline("iphone11_4gb", ram_budget_mb=700)
        try:
            self.assertEqual(pipe.router.ram_budget_mb, 700)
            self.assertEqual(pipe.config_warnings, [])
        finally:
            pipe.close()

    def test_consent_expiry_nan_inf_never_allows(self):
        self.seed()
        scopes = ("aggregates", "prototypes", "confidence")
        for bad in (math.nan, math.inf, -math.inf, True, "9999999999", 1):
            for consent in (Consent(True, scopes, expires_at=bad),
                            {"granted": True, "scopes": list(scopes),
                             "expires_at": bad}):
                with self.subTest(expiry=repr(bad),
                                  kind=type(consent).__name__):
                    t = self.p.decide(text="python bug", consent=consent)
                    self.assertFalse(t["sync"]["allowed"])
                    self.assertEqual(t["sync"]["bytes"], 0)
        ok = self.p.decide(text="python bug", consent=Consent(True, scopes))
        self.assertTrue(ok["sync"]["allowed"])  # no poisoning

    def test_private_content_no_vision_no_digest_leak(self):
        other_private = frame([(10, 10, 60, 30, 120),
                               (20, 300, 40, 40, 90), (60, 300, 40, 40, 200)])
        traces, digests = [], []
        for priv_frame in (PRIV_CHANGED, other_private):
            pipe = ZeroPipeline("iphone11_4gb")
            try:
                d0 = pipe.prime_screen(priv_frame, W, H, tree_text="bank",
                                       private_rects=PRIVATE)
                digests.append(d0.frame_digest)  # public tiles only
                pipe2 = ZeroPipeline("iphone11_4gb")
                try:
                    pipe2.prime_screen(BASE, W, H, tree_text="bank",
                                       private_rects=PRIVATE)
                    traces.append(pipe2.decide(
                        text="phone screen", frame=priv_frame, width=W,
                        height=H, tree_text="bank", private_rects=PRIVATE))
                finally:
                    pipe2.close()
            finally:
                pipe.close()
        self.assertEqual(digests[0], digests[1])
        for t in traces:
            self.assertFalse(t["vision"]["needed"])
            self.assertFalse(t["vision"]["provider_allowed"])
            self.assertEqual(t["vision"]["changed_tiles"], 0)
            self.assertNotIn("digest", repr(t))
        # Different private contents are indistinguishable in the trace.
        self.assertEqual(traces[0]["vision"], traces[1]["vision"])
        self.assertEqual(traces[0]["escalation"], traces[1]["escalation"])
        self.assertEqual(traces[0]["sync"], traces[1]["sync"])

    def test_sticky_private_blocks_provider_after_rect_removed(self):
        self.p.prime_screen(BASE, W, H, tree_text="bank",
                            private_rects=PRIVATE)
        both = frame([(0, 150, W, 160, 220), (20, 300, 80, 40, 250)])
        t = self.p.decide(text="zzzqqq unknown", frame=both, width=W,
                          height=H, tree_text="x", private_rects=[],
                          complexity=0.95)
        self.assertTrue(t["vision"]["needed"], t["vision"])
        self.assertGreater(t["vision"]["sticky_private_tiles"], 0)
        self.assertFalse(t["vision"]["provider_allowed"])
        self.assertTrue(t["vision"]["must_mask_private"])
        self.assertFalse(t["escalation"]["escalate_to_big_zero"])

    def test_stale_tree_hash_after_no_tree_gap(self):
        self.p.prime_screen(BASE, W, H, tree_text="home screen")
        t = self.p.decide(text="phone screen", frame=CHANGED, width=W,
                          height=H, tree_text=None)
        self.assertTrue(t["vision"]["needed"], t["vision"])
        other = frame([(0, 0, W, 180, 230)])
        t = self.p.decide(text="phone screen", frame=other, width=W,
                          height=H, tree_text="home screen")
        self.assertTrue(t["vision"]["needed"], t["vision"])
        self.assertNotEqual(t["vision"]["reason"], "tree_unchanged")

    def test_expert_thrash_bound_long_alternating_session(self):
        texts = ["game level player quest enemy sprite",
                 "summarise video image photo audio clip",
                 "python code bug debug function"]
        anti_thrash_seen = False
        for i in range(240):
            t = self.p.decide(text=texts[i % 3], complexity=0.3)
            self.assertLessEqual(t["experts"]["resident_mb"], 1400)
            self.assertLessEqual(len(t["experts"]["specialists"]), 2)
            anti_thrash_seen |= any(
                d.startswith("anti_thrash")
                for d in t["experts"]["degraded"])
        # Naive alternating reload would load ~240 times; cooldown caps it.
        self.assertLessEqual(self.p.router.loads, 60)
        self.assertLessEqual(self.p.router.evictions, self.p.router.loads)
        self.assertLessEqual(len(self.p.router.resident), 4)
        self.assertTrue(anti_thrash_seen)

    def test_instant_ack_precedes_heavy_steps_always(self):
        scenarios = [
            dict(text="fix this python bug"),
            dict(text="صلح خطأ الكود", battery_pct=math.nan),
            dict(text="zzzqqq", complexity=math.inf, online=False),
            dict(text="phone screen", frame=PRIV_CHANGED, width=W,
                 height=H, private_rects=PRIVATE),
            dict(text="game level", thermal="warm"),
        ]
        for kw in scenarios:
            with self.subTest(kw=str(kw)[:40]):
                t = self.p.decide(**kw)
                self.assertEqual(
                    [s["step"] for s in t["steps"]],
                    ["instant_ack", "vision_gate", "experts",
                     "escalation", "sync"])
                self.assertEqual([s["seq"] for s in t["steps"]],
                                 [1, 2, 3, 4, 5])
                ats = [s["at_ms"] for s in t["steps"]]
                self.assertEqual(ats, sorted(ats))
                self.assertTrue(t["ack"]["text"])

    def test_escalation_on_low_confidence_downloads_nothing(self):
        self.p.decide(text="python code bug debug function")
        before = (self.p.router.loads, self.p.router.evictions,
                  self.p.router.prefetches, list(self.p.router.resident))
        t = self.p.decide(text="zzzqqq unknown", complexity=0.95)
        self.assertTrue(t["escalation"]["escalate_to_big_zero"])
        self.assertEqual(t["experts"]["specialists"], [])
        self.assertEqual(t["sync"]["bytes"], 0)
        after = (self.p.router.loads, self.p.router.evictions,
                 self.p.router.prefetches, list(self.p.router.resident))
        self.assertEqual(before, after)  # decision only; nothing fetched

    def test_consent_fail_closed_zero_bytes_and_no_poisoning(self):
        self.seed()
        scopes = ("aggregates", "prototypes", "confidence")
        valid = self.p.decide(text="python bug",
                              consent=Consent(True, scopes))
        self.assertGreater(valid["sync"]["bytes"], 0)
        for consent in (None, Consent(), Consent(False, scopes),
                        Consent(True, ()), "yes", 123, ["aggregates"],
                        object(), {"granted": True, "scopes": "aggregates"},
                        {"granted": 1, "scopes": list(scopes)}):
            with self.subTest(consent=repr(consent)[:40]):
                t = self.p.decide(text="python bug", consent=consent)
                self.assertFalse(t["sync"]["allowed"])
                self.assertEqual(t["sync"]["bytes"], 0)
        again = self.p.decide(text="python bug",
                              consent=Consent(True, scopes))
        self.assertEqual(again["sync"]["bytes"], valid["sync"]["bytes"])

    def test_invalid_complexity_never_escalates_on_garbage(self):
        for bad in (math.nan, math.inf, -math.inf, True, "high"):
            with self.subTest(complexity=repr(bad)):
                t = self.p.decide(text="python code bug", complexity=bad)
                self.assertTrue(math.isfinite(t["experts"]["complexity"]))
                self.assertEqual(t["experts"]["complexity"], 0.0)
                self.assertFalse(t["escalation"]["escalate_to_big_zero"])
                self.assertIn("complexity_invalid_treated_as_simple",
                              t["experts"]["input_warnings"])

    def test_unknown_thermal_degrades_not_crashes(self):
        for bad in ("warm", None, 42):
            with self.subTest(thermal=repr(bad)):
                t = self.p.decide(
                    text="python code bug security password audit",
                    complexity=0.95, thermal=bad)
                self.assertLessEqual(len(t["experts"]["specialists"]), 1)
                self.assertIn("thermal_unknown_treated_as_serious",
                              t["experts"]["input_warnings"])


if __name__ == "__main__":
    unittest.main()
