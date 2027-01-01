#!/usr/bin/env python3
"""Synthetic tests for the Zero pipeline. Run: python3 -m unittest -v"""
import json
import math
import os
import signal
import stat
import tempfile
import time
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


class _BrokenArabicRouter:
    """Arabic router stub that always raises (fail-safe probe)."""

    def dialect_hint(self, text):
        return "arabizi"

    def route(self, text):
        raise RuntimeError("synthetic arabic router failure")


class _GarbageArabicRouter:
    """Arabic router stub returning a malformed hint."""

    def __init__(self, hint):
        self._hint = hint

    def dialect_hint(self, text):
        return "arabizi"

    def route(self, text):
        return self._hint


def _decision_fields(trace):
    """Trace fields that must be identical with/without the adapter.

    Excludes only the adapter's own trace fields and its fail-safe flag
    in input_warnings (asserted separately); every decision -- ack,
    vision, experts, escalation, sync -- must match exactly.
    """
    experts = {k: v for k, v in trace["experts"].items()
               if not k.startswith(("arabic_", "blood_"))}
    experts["input_warnings"] = [
        w for w in experts["input_warnings"]
        if not w.startswith(("arabic_router_", "blood_core_"))]
    return (trace["ack"], trace["vision"], experts,
            trace["escalation"], trace["sync"])


class ArabicIntegrationTest(unittest.TestCase):
    """Arabic router adapter: hint merges into decide(), budgets and
    safety rules still win, English unchanged, errors fail safe.
    Blood lane disabled here to isolate the Arabic adapter (combined
    Arabic+Blood behaviour is covered in BloodIntegrationTest)."""

    def setUp(self):
        self.p = ZeroPipeline("iphone11_4gb", blood_hint_fn=False)

    def tearDown(self):
        self.p.close()

    def fresh(self, **kw):
        kw.setdefault("blood_hint_fn", False)
        pipe = ZeroPipeline("iphone11_4gb", **kw)
        self.addCleanup(pipe.close)
        return pipe

    def test_gulf_hint_adds_specialist_pipeline_missed(self):
        # classify_text finds nothing in this Gulf phrasing (إشعارات /
        # الجوال forms); the normalised Arabic hint must add phone.
        t = self.p.decide(text="أبغى أشوف إشعارات الجوال وبطارية الهاتف")
        self.assertTrue(t["arabic"]["applied"])
        self.assertEqual(t["arabic"]["dialect_hint"], "gulf")
        self.assertEqual(t["arabic"]["primary"], "phone")
        self.assertEqual(t["experts"]["specialists"], ["phone"])
        self.assertEqual(t["experts"]["task_type"], "phone")
        self.assertTrue(t["experts"]["arabic_hint_applied"])
        self.assertEqual(t["ack"]["language"], "ar")
        self.assertEqual(t["ack"]["source"], "arabic_router_gulf_ack")
        self.assertNotEqual(t["ack"]["text"], "تمام، أشتغل عليها الآن.")
        self.assertEqual(t["steps"][0]["step"], "instant_ack")
        self.assertEqual(t["steps"][0]["text"], t["ack"]["text"])
        self.assertFalse(t["escalation"]["escalate_to_big_zero"])

    def test_egyptian_hint_and_gulf_ack(self):
        t = self.p.decide(text="عايز أشوف اشعارات الموبايل دلوقتي")
        self.assertTrue(t["arabic"]["applied"])
        self.assertEqual(t["arabic"]["dialect_hint"], "egyptian")
        self.assertIn("phone", t["experts"]["specialists"])
        # Ack is Gulf Arabic regardless of input dialect (by design).
        self.assertEqual(t["ack"]["language"], "ar")
        self.assertEqual(t["ack"]["source"], "arabic_router_gulf_ack")

    def test_arabizi_hint_and_gulf_ack(self):
        for text, specialist in (
                ("3ayez asala7 el code delwa2ty", "code"),
                ("abgha asawwi she3ar w logo", "creative")):
            with self.subTest(text=text):
                t = self.fresh().decide(text=text)
                self.assertTrue(t["arabic"]["applied"], t["arabic"])
                self.assertEqual(t["arabic"]["dialect_hint"], "arabizi")
                self.assertIn(specialist, t["experts"]["specialists"])
                self.assertEqual(t["ack"]["language"], "ar")
                self.assertEqual(t["ack"]["source"],
                                 "arabic_router_gulf_ack")

    def test_mixed_arabic_english(self):
        t = self.p.decide(text="أبغى أصلح python bug في الكود")
        self.assertTrue(t["arabic"]["applied"])
        self.assertIn("code", t["experts"]["specialists"])
        self.assertEqual(t["ack"]["language"], "ar")
        self.assertFalse(t["escalation"]["escalate_to_big_zero"])

    def test_hint_raises_only_never_lowers_existing_score(self):
        t = self.p.decide(text="أبغى أصلح خطأ الكود في بايثون الحين")
        self.assertLess(t["arabic"]["merged_scores"]["code"], 0.95)
        self.assertEqual(t["experts"]["scores"]["code"], 0.95)

    def test_english_path_unchanged_vs_disabled_adapter(self):
        texts = ["fix this python bug",
                 "check this password phishing security audit",
                 "hello, how are you",
                 # Ambiguous for the Arabic router, but English must
                 # not inherit its escalation hint or Gulf ack.
                 "game level player media video creative design logo",
                 "summarise this video clip and design a logo"]
        for text in texts:
            with self.subTest(text=text):
                with_adapter = self.fresh().decide(text=text)
                without = self.fresh(arabic_router=False).decide(text=text)
                self.assertFalse(with_adapter["arabic"]["applied"])
                self.assertEqual(with_adapter["arabic"]["reason"],
                                 "not_arabic_english_path_unchanged")
                self.assertIsNone(with_adapter["arabic"]["error"])
                self.assertEqual(_decision_fields(with_adapter),
                                 _decision_fields(without))
                self.assertEqual(with_adapter["ack"], {
                    "text": "Got it — working on it now.",
                    "by": "Zero (shared core expert)", "language": "en"})

    def test_arabic_escalation_hint_raises_but_offline_defers(self):
        ambiguous = "أبغى فيديو وصورة وتصميم شعار ولعبة وجدول بيانات وبحث"
        t = self.fresh().decide(text=ambiguous, online=True)
        self.assertTrue(t["arabic"]["escalate_hint"])
        self.assertTrue(t["escalation"]["escalate_to_big_zero"])
        self.assertIn("arabic_router_escalation_hint",
                      t["escalation"]["reason"])
        # Pre-integration pipeline would not escalate this (scores exist,
        # complexity moderate): the hint raised it, nothing bypassed.
        old = self.fresh(arabic_router=False).decide(text=ambiguous)
        self.assertFalse(old["escalation"]["wanted"])
        offline = self.fresh().decide(text=ambiguous, online=False)
        self.assertTrue(offline["escalation"]["wanted"])
        self.assertFalse(offline["escalation"]["escalate_to_big_zero"])
        self.assertTrue(offline["escalation"]["deferred"])
        self.assertEqual(offline["sync"]["bytes"], 0)

    def test_private_screen_still_wins_over_arabic_hint(self):
        pipe = self.fresh()
        pipe.prime_screen(BASE, W, H, tree_text="bank",
                          private_rects=PRIVATE)
        t = pipe.decide(
            text="أبغى فيديو وصورة وتصميم شعار ولعبة وجدول بيانات وبحث",
            frame=PRIV_CHANGED, width=W, height=H, tree_text="bank",
            private_rects=PRIVATE)
        self.assertTrue(t["arabic"]["applied"])
        self.assertTrue(t["arabic"]["escalate_hint"])
        self.assertFalse(t["vision"]["needed"], t["vision"])
        self.assertFalse(t["vision"]["provider_allowed"])
        self.assertTrue(t["escalation"]["wanted"])
        self.assertFalse(t["escalation"]["escalate_to_big_zero"])
        self.assertEqual(t["escalation"]["reason"],
                         "private_screen_no_provider")
        self.assertFalse(t["sync"]["allowed"])
        self.assertEqual(t["sync"]["bytes"], 0)

    def test_budget_cap_never_exceeded_by_hint(self):
        many = "أبغى فيديو وصورة وتصميم شعار ولعبة وجدول بيانات وبحث"
        t = self.fresh().decide(text=many, complexity=0.95)
        self.assertLessEqual(len(t["experts"]["specialists"]), 2)
        self.assertLessEqual(t["experts"]["resident_mb"],
                             t["experts"]["ram_budget_mb"])
        # Low battery: hint wants phone, budget says shared only.
        low = self.fresh().decide(
            text="أبغى أشوف إشعارات الجوال وبطارية الهاتف",
            battery_pct=8, charging=False)
        self.assertTrue(low["arabic"]["applied"])
        self.assertEqual(low["experts"]["specialists"], [])
        self.assertEqual(low["experts"]["shared"], "core")
        # Tight RAM budget still caps resident memory with a hint.
        tight = self.fresh(ram_budget_mb=700).decide(
            text="أبغى أصلح خطأ الكود وكلمة المرور والحماية",
            complexity=0.95)
        self.assertTrue(tight["arabic"]["applied"])
        self.assertLessEqual(len(tight["experts"]["specialists"]), 2)
        self.assertLessEqual(tight["experts"]["resident_mb"], 700)

    def test_broken_arabic_router_fails_safe_flagged(self):
        for text in ("أبغى أصلح خطأ الكود في بايثون الحين",
                     "3ayez asala7 el code delwa2ty"):
            with self.subTest(text=text):
                broken = self.fresh(
                    arabic_router=_BrokenArabicRouter()).decide(text=text)
                old = self.fresh(arabic_router=False).decide(text=text)
                self.assertFalse(broken["arabic"]["applied"])
                self.assertEqual(
                    broken["arabic"]["error"],
                    "arabic_router_error_failsafe:RuntimeError")
                self.assertIn(broken["arabic"]["error"],
                              broken["experts"]["input_warnings"])
                # Exact pre-integration behaviour, ack included.
                self.assertEqual(_decision_fields(broken),
                                 _decision_fields(old))

    def test_garbage_arabic_hint_fails_safe_flagged(self):
        garbage = [
            {"primary": "nope", "secondary": None, "confidence": 0.9,
             "scores": {}, "ack": "تمام", "escalate_big": False,
             "escalation_reasons": [], "dialect_hint": "gulf"},
            {"primary": "code", "secondary": None,
             "confidence": float("nan"), "scores": {"code": 2.2},
             "ack": "تمام", "escalate_big": False,
             "escalation_reasons": [], "dialect_hint": "gulf"},
            {"primary": "code", "secondary": None, "confidence": 0.9,
             "scores": {"code": 2.2}, "ack": "  ",
             "escalate_big": False, "escalation_reasons": [],
             "dialect_hint": "gulf"},
            "not a dict",
        ]
        for hint in garbage:
            with self.subTest(hint=repr(hint)[:40]):
                t = self.fresh(
                    arabic_router=_GarbageArabicRouter(hint)).decide(
                        text="أبغى أصلح خطأ الكود في بايثون الحين")
                self.assertFalse(t["arabic"]["applied"])
                self.assertEqual(
                    t["arabic"]["error"],
                    "arabic_router_error_failsafe:ValueError")
                self.assertEqual(t["ack"]["text"],
                                 "تمام، أشتغل عليها الآن.")
                self.assertIn("code", t["experts"]["specialists"])

    def test_disabled_adapter_is_old_behaviour_unflagged(self):
        t = self.fresh(arabic_router=False).decide(
            text="أبغى أشوف إشعارات الجوال وبطارية الهاتف")
        self.assertFalse(t["arabic"]["applied"])
        self.assertEqual(t["arabic"]["reason"], "arabic_router_disabled")
        self.assertIsNone(t["arabic"]["error"])
        self.assertEqual(t["ack"]["text"], "تمام، أشتغل عليها الآن.")
        self.assertEqual(t["experts"]["specialists"], [])

    def test_arabic_sync_consent_rules_unchanged(self):
        for i in range(5):
            self.p.remember(f"python function bug debug note {i}",
                            tags=("code",))
        no = self.p.decide(text="أبغى أصلح الكود")
        self.assertFalse(no["sync"]["allowed"])
        self.assertEqual(no["sync"]["bytes"], 0)
        yes = self.p.decide(
            text="أبغى أصلح الكود",
            consent=Consent(True, ("aggregates", "prototypes",
                                   "confidence")))
        self.assertTrue(yes["sync"]["allowed"], yes["sync"])
        self.assertLessEqual(yes["sync"]["bytes"], 8192)


def _blood_hint_dict(**over):
    hint = {"applied": True, "source": "blood_core", "derivative": "core",
            "intent": "ask", "danger": 0, "privacy": 0, "action": "answer",
            "confidence": 0.35, "engine": "blood", "scores": {}}
    hint.update(over)
    return hint


def _strip_timing(trace):
    blood = {k: v for k, v in trace["blood_core"].items()
             if k != "took_ms"}
    return blood


class BloodIntegrationTest(unittest.TestCase):
    """Blood core lane: global routing hint + raise-only safety gate.
    Python shell/fallback and pipeline validation win over Blood;
    missing/failing Blood = exact pre-Blood decision."""

    def fresh(self, **kw):
        pipe = ZeroPipeline("iphone11_4gb", **kw)
        self.addCleanup(pipe.close)
        return pipe

    def test_multilingual_cases_from_blood_resident(self):
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                            "..", "zero-blood-resident", "cases.json")
        with open(path, encoding="utf-8") as f:
            cases = json.load(f)["cases"]
        langs = {c["lang"] for c in cases}
        self.assertTrue({"ar", "en", "es", "fr", "de", "zh", "ja", "hi",
                         "ur", "ru"} <= langs, langs)
        pipe = self.fresh()  # one warm resident for all 88 cases
        pid = None
        for i, case in enumerate(cases):
            with self.subTest(lang=case["lang"], text=case["text"]):
                t = pipe.decide(text=case["text"])
                self.assertTrue(t["blood_core"]["applied"], t["blood_core"])
                self.assertEqual(t["blood_core"]["engine"],
                                 "blood-resident")
                self.assertEqual(t["blood_core"]["seq"], i + 1)
                self.assertTrue(t["blood_core"]["ack_key"].startswith(
                    "ack."))
                if pid is None:
                    pid = pipe.blood_pid
                    self.assertIsNotNone(pid)
                self.assertEqual(pipe.blood_pid, pid)  # never respawned
                self.assertEqual(t["blood_core"]["derivative"],
                                 case["expect"])
                self.assertEqual(t["steps"][0]["step"], "instant_ack")
                self.assertLessEqual(len(t["experts"]["specialists"]), 2)
                self.assertLessEqual(t["experts"]["resident_mb"],
                                     t["experts"]["ram_budget_mb"])
                self.assertTrue(all(0.0 <= v <= 1.0 for v in
                                    t["experts"]["scores"].values()))
                if case["expect"] == "core":
                    self.assertEqual(t["blood_core"]["merged_scores"], {})
                else:
                    self.assertEqual(
                        list(t["blood_core"]["merged_scores"]),
                        [case["expect"]])
                    self.assertIn(case["expect"], t["experts"]["scores"])

    def test_global_not_arabic_only_specialist_loaded(self):
        # classify_text finds nothing in these; Blood must add security
        # for Spanish, Chinese and Russian alike. Ack stays English
        # (interface language); Arabic strength is separate.
        for text in ("revisa la seguridad de la cuenta",
                     "检查账户安全",
                     "проверь безопасность аккаунта"):
            with self.subTest(text=text):
                t = self.fresh().decide(text=text)
                self.assertEqual(t["experts"]["specialists"], ["security"])
                self.assertEqual(t["ack"]["language"], "en")
                self.assertEqual(t["steps"][0]["step"], "instant_ack")

    def test_missing_binary_exact_pre_blood_behaviour(self):
        texts = ["revisa la seguridad de la cuenta",
                 "my password is hunter2", "delete this and pay now",
                 "أبغى أشوف إشعارات الجوال وبطارية الهاتف",
                 "logo", "hello, how are you"]
        for text in texts:
            with self.subTest(text=text):
                missing = self.fresh(
                    blood_binary="/nonexistent/zero_blood_resident").decide(
                        text=text, complexity=0.95)
                before = self.fresh(blood_hint_fn=False).decide(
                    text=text, complexity=0.95)
                self.assertFalse(missing["blood_core"]["applied"])
                self.assertEqual(missing["blood_core"]["engine"],
                                 "fallback")
                self.assertEqual(
                    missing["blood_core"]["reason"],
                    "blood_binary_unavailable_shell_fallback_"
                    "existing_pipeline")
                self.assertIsNone(missing["blood_core"]["error"])
                # Every decision field identical to pre-Blood pipeline.
                self.assertEqual(_decision_fields(missing),
                                 _decision_fields(before))
                self.assertEqual(missing["safety"], before["safety"])
                self.assertEqual(missing["experts"]["input_warnings"],
                                 before["experts"]["input_warnings"])

    def test_garbage_and_timeout_binary_exact_pre_blood(self):
        scripts = {"garbage": "#!/bin/sh\necho not-json\n",
                   "exit1": "#!/bin/sh\nexit 1\n",
                   # Resident timeout is 100 ms; bounded, then fallback.
                   "timeout": "#!/bin/sh\nsleep 5\n"}
        with tempfile.TemporaryDirectory() as tmp:
            for name, body in scripts.items():
                with self.subTest(binary=name):
                    path = os.path.join(tmp, name)
                    with open(path, "w") as f:
                        f.write(body)
                    os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR)
                    t = self.fresh(blood_binary=path).decide(
                        text="revisa la seguridad", complexity=0.95)
                    before = self.fresh(blood_hint_fn=False).decide(
                        text="revisa la seguridad", complexity=0.95)
                    self.assertFalse(t["blood_core"]["applied"])
                    self.assertEqual(t["blood_core"]["engine"], "fallback")
                    self.assertEqual(_decision_fields(t),
                                     _decision_fields(before))

    def test_invalid_blood_output_fails_safe_flagged(self):
        marker = "MARKERXYZ"
        garbage = [
            _blood_hint_dict(derivative="nope"),
            _blood_hint_dict(confidence=float("nan")),
            _blood_hint_dict(confidence=1.5),
            _blood_hint_dict(derivative="code", confidence=0.62,
                             scores={"code": 1.5}),
            # Extra specialist smuggled past the one-derivative rule.
            _blood_hint_dict(derivative="code", confidence=0.62,
                             scores={"code": 0.62, "security": 0.62}),
            _blood_hint_dict(danger=True),
            _blood_hint_dict(privacy=9),
            _blood_hint_dict(action="allow_everything"),
            _blood_hint_dict(intent="whatever"),
            _blood_hint_dict(engine="mystery"),
            _blood_hint_dict(engine="blood-resident", ack_key="evil"),
            _blood_hint_dict(engine="blood-resident", seq=0),
            _blood_hint_dict(engine="blood-resident", seq=True),
            _blood_hint_dict(applied="yes"),
            # Normalised user text must never reach the trace.
            _blood_hint_dict(derivative="nope", normalized=marker),
            "not a dict", None,
        ]
        for hint in garbage:
            with self.subTest(hint=repr(hint)[:50]):
                t = self.fresh(
                    blood_hint_fn=lambda text, device=None, h=hint: h,
                ).decide(text="fix this python bug")
                before = self.fresh(blood_hint_fn=False).decide(
                    text="fix this python bug")
                self.assertFalse(t["blood_core"]["applied"])
                self.assertTrue(t["blood_core"]["error"].startswith(
                    "blood_core_error_failsafe:"))
                self.assertIn(t["blood_core"]["error"],
                              t["experts"]["input_warnings"])
                self.assertEqual(_decision_fields(t),
                                 _decision_fields(before))
                self.assertNotIn(marker, repr(t))

        def boom(text, device=None):
            raise TimeoutError("synthetic blood timeout")

        t = self.fresh(blood_hint_fn=boom).decide(text="fix this bug")
        self.assertFalse(t["blood_core"]["applied"])
        self.assertEqual(t["blood_core"]["error"],
                         "blood_core_error_failsafe:TimeoutError")
        self.assertIn("code", t["experts"]["specialists"])

    def test_block_secret_no_provider_escalation_sync_or_remember(self):
        pipe = self.fresh()
        for i in range(5):
            pipe.remember(f"python function bug debug note {i}",
                          tags=("code",))
        pipe.prime_screen(BASE, W, H, tree_text="list")
        marker = "MARKERXYZ"
        t = pipe.decide(
            text=f"my password is {marker}", frame=CHANGED, width=W,
            height=H, tree_text="detail", complexity=0.95, remember=True,
            consent=Consent(True, ("aggregates", "prototypes",
                                   "confidence")))
        self.assertEqual(t["blood_core"]["action"], "block")
        self.assertTrue(t["vision"]["needed"])
        self.assertFalse(t["vision"]["provider_allowed"])
        self.assertTrue(t["vision"]["provider_blocked_by_blood_safety"])
        self.assertTrue(t["escalation"]["wanted"])
        self.assertFalse(t["escalation"]["escalate_to_big_zero"])
        self.assertEqual(t["escalation"]["reason"],
                         "blood_safety_block_no_provider")
        self.assertFalse(t["escalation"]["needs_confirmation"])
        self.assertEqual(t["safety"]["reason"],
                         "remove_secret_before_continuing")
        self.assertEqual(t["sync"], {"allowed": False, "bytes": 0,
                                     "reason": "blood_safety_block_no_sync"})
        self.assertNotIn(marker, repr(t))
        self.assertNotIn(marker,
                         pipe.store.full_export_local().decode())

    def test_ask_confirm_multilingual_holds_escalation(self):
        for text in ("delete this file and pay now",
                     "supprimer ce fichier", "删除这个文件",
                     "pagar ahora"):
            with self.subTest(text=text):
                t = self.fresh().decide(text=text, complexity=0.95)
                self.assertEqual(t["blood_core"]["action"], "ask_confirm")
                self.assertTrue(t["safety"]["needs_confirmation"])
                self.assertTrue(t["escalation"]["needs_confirmation"])
                self.assertFalse(t["escalation"]["escalate_to_big_zero"])
                self.assertTrue(t["escalation"]["deferred"])
                self.assertEqual(
                    t["escalation"]["reason"],
                    "blood_ask_confirm_before_escalation")
        # ask_confirm does not block consented sync of unrelated graph.
        pipe = self.fresh()
        for i in range(5):
            pipe.remember(f"python function bug debug note {i}",
                          tags=("code",))
        t = pipe.decide(
            text="delete this file",
            consent=Consent(True, ("aggregates", "prototypes",
                                   "confidence")))
        self.assertTrue(t["sync"]["allowed"], t["sync"])

    def test_privacy_hint_blocks_provider_and_escalation(self):
        pipe = self.fresh()
        pipe.prime_screen(BASE, W, H, tree_text="list")
        t = pipe.decide(text="my private photos", frame=CHANGED, width=W,
                        height=H, tree_text="detail", complexity=0.95)
        self.assertEqual(t["blood_core"]["privacy"], 2)
        self.assertFalse(t["vision"]["provider_allowed"])
        self.assertFalse(t["escalation"]["escalate_to_big_zero"])
        self.assertEqual(t["escalation"]["reason"],
                         "blood_privacy_no_provider")
        self.assertFalse(t["safety"]["needs_confirmation"])

    def test_private_tiles_non_leak_with_blood(self):
        other_private = frame([(10, 10, 60, 30, 120),
                               (20, 300, 40, 40, 90), (60, 300, 40, 40, 200)])
        traces = []
        for priv_frame in (PRIV_CHANGED, other_private):
            pipe = self.fresh()
            pipe.prime_screen(BASE, W, H, tree_text="bank",
                              private_rects=PRIVATE)
            traces.append(pipe.decide(
                text="zzzqqq unknown", frame=priv_frame, width=W,
                height=H, tree_text="bank", private_rects=PRIVATE,
                complexity=0.95))
        for t in traces:
            self.assertTrue(t["blood_core"]["applied"])
            self.assertEqual(t["blood_core"]["action"], "escalate_big")
            self.assertFalse(t["vision"]["needed"])
            self.assertFalse(t["vision"]["provider_allowed"])
            self.assertFalse(t["escalation"]["escalate_to_big_zero"])
            self.assertEqual(t["escalation"]["reason"],
                             "private_screen_no_provider")
            self.assertNotIn("digest", repr(t))
            self.assertNotIn("normalized", repr(t))
        self.assertEqual(traces[0]["vision"], traces[1]["vision"])
        self.assertEqual(traces[0]["escalation"], traces[1]["escalation"])
        self.assertEqual(traces[0]["sync"], traces[1]["sync"])
        self.assertEqual(_strip_timing(traces[0]),
                         _strip_timing(traces[1]))
        # Sticky formerly-private tiles still win over Blood escalation.
        pipe = self.fresh()
        pipe.prime_screen(BASE, W, H, tree_text="bank",
                          private_rects=PRIVATE)
        both = frame([(0, 150, W, 160, 220), (20, 300, 80, 40, 250)])
        t = pipe.decide(text="zzzqqq unknown", frame=both, width=W,
                        height=H, tree_text="x", private_rects=[],
                        complexity=0.95)
        self.assertGreater(t["vision"]["sticky_private_tiles"], 0)
        self.assertFalse(t["vision"]["provider_allowed"])
        self.assertTrue(t["vision"]["must_mask_private"])
        self.assertFalse(t["escalation"]["escalate_to_big_zero"])

    def test_budgets_never_weakened_by_blood(self):
        low = self.fresh().decide(
            text="revisa la seguridad de la cuenta",
            battery_pct=8, charging=False)
        self.assertTrue(low["blood_core"]["applied"])
        self.assertEqual(low["experts"]["specialists"], [])
        self.assertEqual(low["experts"]["shared"], "core")
        tight = self.fresh(ram_budget_mb=700).decide(
            text="game level player media video creative design logo "
                 "security code data research",
            complexity=0.95)
        self.assertLessEqual(len(tight["experts"]["specialists"]), 2)
        self.assertLessEqual(tight["experts"]["resident_mb"], 700)
        nan_batt = self.fresh().decide(
            text="检查账户安全", battery_pct=math.nan)
        self.assertEqual(nan_batt["experts"]["specialists"], [])

    def test_raise_only_never_lowers_or_clears(self):
        # Existing 0.95 keyword evidence survives a 0.62 Blood score.
        hint = _blood_hint_dict(derivative="code", confidence=0.62,
                                scores={"code": 0.62})
        t = self.fresh(
            blood_hint_fn=lambda text, device=None: hint).decide(
                text="python code bug debug function compile")
        self.assertEqual(t["experts"]["scores"]["code"], 0.95)
        # A benign Blood hint clears neither offline deferral nor the
        # Arabic escalation hint.
        benign = lambda text, device=None: _blood_hint_dict()  # noqa: E731
        off = self.fresh(blood_hint_fn=benign).decide(
            text="zzzqqq unknown", complexity=0.95, online=False)
        self.assertTrue(off["escalation"]["wanted"])
        self.assertFalse(off["escalation"]["escalate_to_big_zero"])
        self.assertTrue(off["escalation"]["deferred"])
        ar = self.fresh(blood_hint_fn=benign).decide(
            text="أبغى فيديو وصورة وتصميم شعار ولعبة وجدول بيانات وبحث")
        self.assertTrue(ar["arabic"]["escalate_hint"])
        self.assertTrue(ar["escalation"]["escalate_to_big_zero"])

    def test_blood_escalation_hint_raises_only(self):
        # "logo": keyword evidence exists (old pipeline stays local at
        # low complexity) but Blood core confidence is low.
        before = self.fresh(blood_hint_fn=False).decide(
            text="logo", complexity=0.1)
        self.assertFalse(before["escalation"]["wanted"])
        t = self.fresh().decide(text="logo", complexity=0.1)
        self.assertEqual(t["blood_core"]["action"], "escalate_big")
        self.assertTrue(t["escalation"]["escalate_to_big_zero"])
        self.assertIn("blood_core_escalation_hint",
                      t["escalation"]["reason"])

    def test_combined_arabic_and_blood(self):
        t = self.fresh().decide(
            text="أبغى أشوف إشعارات الجوال وبطارية الهاتف")
        self.assertTrue(t["arabic"]["applied"])
        self.assertTrue(t["blood_core"]["applied"])
        self.assertEqual(t["ack"]["source"], "arabic_router_gulf_ack")
        self.assertEqual(t["experts"]["specialists"], ["phone"])
        self.assertGreaterEqual(
            t["experts"]["scores"]["phone"],
            t["arabic"]["merged_scores"]["phone"])
        self.assertEqual(t["steps"][0]["step"], "instant_ack")

    def test_ack_first_and_empty_text(self):
        for text in ("revisa la seguridad", "检查账户安全",
                     "my password is x"):
            t = self.fresh().decide(text=text)
            self.assertEqual(
                [s["step"] for s in t["steps"]],
                ["instant_ack", "vision_gate", "experts", "escalation",
                 "sync"])
            self.assertTrue(t["ack"]["text"])
        for text in ("", None, "   "):
            t = self.fresh().decide(text=text)
            self.assertFalse(t["blood_core"]["applied"])
            self.assertEqual(t["blood_core"]["reason"], "empty_text")
            self.assertEqual(t["steps"][0]["step"], "instant_ack")


_FAKE_RESIDENT = """#!/usr/bin/env python3
import json, os, sys, time
counter = __COUNTER__
mode = __MODE__
for line in sys.stdin:
    req = json.loads(line)
    n = 0
    if os.path.exists(counter):
        n = int(open(counter).read() or 0)
    n += 1
    open(counter, "w").write(str(n))
    if mode == "die_second" and n == 2:
        sys.exit(1)  # dies mid-stream, no reply
    if mode == "garbage_first" and n == 1:
        print("not-json", flush=True); continue
    if mode == "sleep_first" and n == 1:
        time.sleep(5)
    print(json.dumps({"v": 1, "id": req["id"], "derivative": "code",
        "intent": "fix", "danger": 0, "privacy": 0, "confidence": 62,
        "action": "answer", "normalized": "", "engine": "blood-resident",
        "seq": n, "ack_key": "ack.code",
        "modality": req.get("modality", "text")}), flush=True)
"""


class ResidentLifecycleTest(unittest.TestCase):
    """Resident process: warm reuse, death/garbage/timeout mid-stream
    -> exact pre-Blood fallback for that event, restart for the next,
    bounded close with no zombie."""

    def fresh(self, **kw):
        pipe = ZeroPipeline("iphone11_4gb", **kw)
        self.addCleanup(pipe.close)
        return pipe

    def fake(self, tmp, mode):
        counter = os.path.join(tmp, "count")
        path = os.path.join(tmp, "fake_resident")
        with open(path, "w") as f:
            f.write(_FAKE_RESIDENT.replace("__COUNTER__", repr(counter))
                              .replace("__MODE__", repr(mode)))
        os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR)
        return path

    def assert_exact_fallback(self, t, text, prior=()):
        twin = self.fresh(blood_hint_fn=False)
        for earlier in prior:  # same event history / load state
            twin.decide(text=earlier)
        before = twin.decide(text=text)
        self.assertFalse(t["blood_core"]["applied"])
        self.assertEqual(t["blood_core"]["engine"], "fallback")
        self.assertIsNone(t["blood_core"]["error"])
        self.assertEqual(_decision_fields(t), _decision_fields(before))
        self.assertEqual(t["safety"], before["safety"])

    def test_resident_dies_mid_stream_then_restarts(self):
        with tempfile.TemporaryDirectory() as tmp:
            pipe = self.fresh(blood_binary=self.fake(tmp, "die_second"))
            t1 = pipe.decide(text="fix the code bug")
            self.assertTrue(t1["blood_core"]["applied"])
            pid1 = pipe.blood_pid
            t2 = pipe.decide(text="fix the code bug")  # resident dies
            self.assert_exact_fallback(t2, "fix the code bug",
                                       prior=("fix the code bug",))
            t3 = pipe.decide(text="fix the code bug")  # restarted
            self.assertTrue(t3["blood_core"]["applied"], t3["blood_core"])
            self.assertNotEqual(pipe.blood_pid, pid1)
            self.assertGreaterEqual(pipe.blood_stats()["restarts"], 1)
            self.assertEqual(pipe.blood_stats()["fallback"], 1)

    def test_garbage_line_then_restart_recovers(self):
        with tempfile.TemporaryDirectory() as tmp:
            pipe = self.fresh(blood_binary=self.fake(tmp, "garbage_first"))
            self.assert_exact_fallback(
                pipe.decide(text="fix the code bug"), "fix the code bug")
            t = pipe.decide(text="fix the code bug")
            self.assertTrue(t["blood_core"]["applied"], t["blood_core"])
            self.assertEqual(t["blood_core"]["derivative"], "code")

    def test_timeout_bounded_then_restart_recovers(self):
        with tempfile.TemporaryDirectory() as tmp:
            pipe = self.fresh(blood_binary=self.fake(tmp, "sleep_first"),
                              blood_timeout_s=0.2)
            s = time.perf_counter()
            t = pipe.decide(text="fix the code bug")
            self.assertLess(time.perf_counter() - s, 2.0)  # no hang
            self.assert_exact_fallback(t, "fix the code bug")
            self.assertEqual(pipe.blood_stats()["timeouts"], 1)
            t = pipe.decide(text="fix the code bug")
            self.assertTrue(t["blood_core"]["applied"], t["blood_core"])

    def test_external_kill_next_decision_new_pid(self):
        pipe = self.fresh()
        pipe.decide(text="fix the code bug")
        pid1 = pipe.blood_pid
        os.kill(pid1, signal.SIGKILL)
        # Wait until the death is observable; a kill racing the next
        # request instead yields exact fallback for that one event
        # (covered by dies-mid-stream), then restart.
        for _ in range(200):
            if pipe._resident._proc.poll() is not None:
                break
            time.sleep(0.005)
        t = pipe.decide(text="revisa la seguridad")
        self.assertTrue(t["blood_core"]["applied"], t["blood_core"])
        self.assertNotEqual(pipe.blood_pid, pid1)

    def test_close_reaps_no_zombie_idempotent(self):
        pipe = ZeroPipeline("iphone11_4gb")
        pipe.decide(text="fix the code bug")
        pid = pipe.blood_pid
        s = time.perf_counter()
        pipe.close()
        pipe.close()
        self.assertLess(time.perf_counter() - s, 2.0)
        self.assertIsNone(pipe.blood_pid)
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)  # reaped, not a zombie

    def test_missing_binary_budgeted_fallback_never_hangs(self):
        pipe = self.fresh(blood_binary="/nonexistent/zero_blood_resident")
        self.assert_exact_fallback(
            pipe.decide(text="fix the code bug"), "fix the code bug")
        for _ in range(7):  # same-pipe state moves; fallback stays exact
            t = pipe.decide(text="fix the code bug")
            self.assertFalse(t["blood_core"]["applied"])
            self.assertEqual(t["blood_core"]["engine"], "fallback")
        stats = pipe.blood_stats()
        self.assertEqual(stats["blood"], 0)
        self.assertEqual(stats["fallback"], 8)
        self.assertLessEqual(stats["restarts"], 5)

    def test_modality_metadata_and_invalid_modality(self):
        pipe = self.fresh()
        t = pipe.decide(text="look at this", modality="image")
        self.assertEqual(t["blood_core"]["derivative"], "media")
        self.assertEqual(t["blood_core"]["ack_key"], "ack.media")
        t = pipe.decide(text="fix the code bug", modality="bogus")
        self.assertEqual(t["blood_core"]["modality"], "text")
        self.assertTrue(t["blood_core"]["applied"])

    def test_invalid_timeout_config_falls_back_bounded(self):
        pipe = self.fresh(blood_timeout_s=float("nan"))
        self.assertIn("blood_timeout_invalid_fell_back_to_100ms",
                      pipe.config_warnings)
        self.assertTrue(pipe.decide(text="fix the code bug")
                        ["blood_core"]["applied"])

    def test_on_ack_fires_before_heavy_steps_and_never_breaks(self):
        pipe = self.fresh()
        seen = []
        t = pipe.decide(text="fix the code bug",
                        on_ack=lambda ack: seen.append(dict(ack)))
        self.assertEqual(seen, [t["ack"]])
        # A raising callback is flagged, never fatal.
        def boom(ack):
            raise RuntimeError("synthetic")
        t = pipe.decide(text="fix the code bug", on_ack=boom)
        self.assertTrue(t["blood_core"]["applied"])
        self.assertIn("ack_callback_error_ignored:RuntimeError",
                      t["experts"]["input_warnings"])

    def test_reload_blood_new_epoch_seq_restarts_state_kept(self):
        pipe = self.fresh()
        t1 = pipe.decide(text="fix the code bug")
        pid1, epoch1 = pipe.blood_pid, pipe.blood_epoch
        self.assertEqual(t1["blood_core"]["epoch"], epoch1)
        epoch2 = pipe.reload_blood()
        self.assertEqual(epoch2, epoch1 + 1)
        t2 = pipe.decide(text="fix the code bug")
        self.assertTrue(t2["blood_core"]["applied"])
        self.assertEqual(t2["blood_core"]["epoch"], epoch2)
        self.assertEqual(t2["blood_core"]["seq"], 1)
        self.assertNotIn(pipe.blood_pid, (None, pid1))
        # No resident lane -> nothing to reload, no state change.
        disabled = self.fresh(blood_hint_fn=False)
        self.assertIsNone(disabled.reload_blood())


if __name__ == "__main__":
    unittest.main()
