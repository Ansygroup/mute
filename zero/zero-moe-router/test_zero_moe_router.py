#!/usr/bin/env python3
"""Tests for zero_moe_router_budget. Synthetic data only."""
import unittest

from zero_moe_router import (DEVICES, LOAD_ALL_MB, SHARED, SPECIALISTS,
                             MoeRouter)


class TestRouter(unittest.TestCase):
    def test_shared_always_and_max_two(self):
        r = MoeRouter("modern_phone")
        out = r.route("code", {n: 0.99 for n in SPECIALISTS},
                      complexity=1.0)
        self.assertEqual(out["shared"], "core")
        self.assertLessEqual(len(out["specialists"]), 2)
        self.assertLess(len(out["resident"]), 8)  # never load-all

    def test_chat_is_shared_only(self):
        out = MoeRouter().route("chat", {"code": 0.1})
        self.assertEqual(out["specialists"], [])
        self.assertEqual(out["resident_mb"], SHARED["ram_mb"])

    def test_second_needs_ratio_and_complexity(self):
        r = MoeRouter("modern_phone")
        weak = r.route("code", {"code": 0.9, "data": 0.4},
                       complexity=1.0, prefetch=False)
        self.assertEqual(weak["specialists"], ["code"])
        simple = r.route("code", {"code": 0.9, "data": 0.8},
                         complexity=0.1, prefetch=False)
        self.assertEqual(simple["specialists"], ["code"])
        both = r.route("code", {"code": 0.9, "data": 0.8},
                       complexity=0.9, prefetch=False)
        self.assertEqual(both["specialists"], ["code", "data"])

    def test_iphone11_budget_never_exceeded(self):
        r = MoeRouter("iphone11_4gb")
        for name in SPECIALISTS:  # cycle every specialist through
            out = r.route(name, {name: 0.95}, complexity=0.9)
            self.assertLessEqual(out["resident_mb"],
                                 DEVICES["iphone11_4gb"]["ram_budget_mb"])
        self.assertLess(r.peak_resident_mb, LOAD_ALL_MB)

    def test_heaviest_pair_degrades_on_iphone11(self):
        # shared 256 + game 1024 + code 512 = 1792 > 1400 budget
        out = MoeRouter("iphone11_4gb").route(
            "game", {"game": 0.95, "code": 0.9}, complexity=1.0,
            prefetch=False)
        self.assertEqual(out["specialists"], ["game"])
        self.assertIn("ram_budget:code", out["degraded"])

    def test_lru_evicts_coldest_not_selected(self):
        r = MoeRouter("iphone11_4gb")  # budget 1400
        r.route("code", {"code": 0.9}, prefetch=False)      # 768
        r.route("media", {"media": 0.9}, prefetch=False)    # 1536>1400
        # media load must evict code (coldest), keep shared
        self.assertEqual(r.resident_mb(), 256 + 768)
        self.assertIn("media", r.resident)
        self.assertNotIn("code", r.resident)
        # touch media, then load security: fits alongside (1408? no:
        # 256+768+384=1408 > 1400) so coldest non-selected evicted
        out = r.route("security", {"security": 0.9}, prefetch=False)
        self.assertEqual(out["evicted"], ["media"])
        self.assertEqual(out["specialists"], ["security"])

    def test_cache_hit_no_reload(self):
        r = MoeRouter("modern_phone")
        r.route("code", {"code": 0.9}, prefetch=False)
        loads = r.loads
        out = r.route("code", {"code": 0.9}, prefetch=False)
        self.assertEqual(out["cache_hits"], ["code"])
        self.assertEqual(r.loads, loads)

    def test_low_battery_and_thermal_degrade(self):
        r = MoeRouter("modern_phone")
        out = r.route("code", {"code": 0.9, "data": 0.85},
                      complexity=1.0, battery_pct=20, prefetch=False)
        self.assertEqual(out["specialists"], ["code"])
        self.assertIn("battery_low", out["degraded"])
        out = r.route("code", {"code": 0.9}, battery_pct=5,
                      prefetch=False)
        self.assertEqual(out["specialists"], [])
        self.assertIn("battery_critical", out["degraded"])
        # charging cancels the battery cap
        out = r.route("code", {"code": 0.9, "data": 0.85},
                      complexity=1.0, battery_pct=5, charging=True,
                      prefetch=False)
        self.assertEqual(len(out["specialists"]), 2)
        out = r.route("code", {"code": 0.9, "data": 0.85},
                      complexity=1.0, thermal="serious", prefetch=False)
        self.assertEqual(out["specialists"], ["code"])
        out = r.route("code", {"code": 0.9}, thermal="critical",
                      prefetch=False)
        self.assertEqual(out["specialists"], [])

    def test_energy_budget_drops_tail(self):
        out = MoeRouter("modern_phone").route(
            "code", {"code": 0.9, "data": 0.85}, complexity=1.0,
            energy_budget_units=2.0, prefetch=False)  # shared+code=2.8
        self.assertEqual(out["specialists"], [])
        self.assertTrue(any(d.startswith("energy_budget")
                            for d in out["degraded"]))

    def test_prefetch_only_into_headroom(self):
        r = MoeRouter("iphone11_4gb")
        out = r.route("code", {"security": 0.9})  # predicts code next
        self.assertEqual(out["prefetched"], "code")
        self.assertIn("code", r.resident)
        # next code task is a cache hit served from the prefetch
        out = r.route("code", {"code": 0.9}, prefetch=False)
        self.assertEqual(out["cache_hits"], ["code"])
        self.assertEqual(r.prefetch_used, 1)
        # low battery: no prefetch
        r2 = MoeRouter("iphone11_4gb")
        out = r2.route("code", {"security": 0.9}, battery_pct=20)
        self.assertIsNone(out["prefetched"])
        # no headroom: prefetch must not evict to make room
        r3 = MoeRouter("low_phone_2gb")  # budget 700
        out = r3.route("game", {"media": 0.9})  # 256+768>700: dropped
        self.assertEqual(out["specialists"], [])
        self.assertIsNone(out["prefetched"])  # game 1024 cannot fit

    def test_unknown_specialist_ignored_and_bad_inputs(self):
        out = MoeRouter().route("code", {"nope": 0.9, "code": 0.9},
                                prefetch=False)
        self.assertEqual(out["unknown_ignored"], ["nope"])
        self.assertEqual(out["specialists"], ["code"])
        with self.assertRaises(ValueError):
            MoeRouter("toaster")
        with self.assertRaises(ValueError):
            MoeRouter().route(thermal="melting")
        with self.assertRaises(ValueError):
            MoeRouter(ram_budget_mb=10)

    def test_resident_cap_never_approaches_all(self):
        r = MoeRouter("big_zero")  # RAM budget effectively infinite
        for name in SPECIALISTS:
            r.route(name, {name: 0.95}, prefetch=False)
            self.assertLessEqual(len(r.resident), 4)

    def test_degraded_only_when_something_lost(self):
        # low battery caps at 1, but only 1 was wanted: not degraded
        out = MoeRouter("modern_phone").route(
            "code", {"code": 0.9}, battery_pct=20, prefetch=False)
        self.assertEqual(out["specialists"], ["code"])
        self.assertEqual(out["degraded"], [])

    def test_resident_bonus_prefers_loaded_specialist(self):
        r = MoeRouter("modern_phone")
        r.route("code", {"code": 0.9}, prefetch=False)
        # data scores higher raw, code wins on resident bonus
        out = r.route("data", {"code": 0.80, "data": 0.85},
                      complexity=0.1, prefetch=False)
        self.assertEqual(out["specialists"], ["code"])
        self.assertEqual(out["cache_hits"], ["code"])

    def test_eight_specialists_table(self):
        self.assertEqual(len(SPECIALISTS), 8)
        self.assertEqual(LOAD_ALL_MB, 256 + 384 + 512 + 768 + 1024
                         + 384 + 512 + 256 + 384)


if __name__ == "__main__":
    unittest.main(verbosity=2)


# --- regression tests from zero-audit-0535 probes (2026-12-29) ---
import math


class TestAuditRegressions(unittest.TestCase):
    def test_nan_battery_is_conservative_not_unlimited(self):
        for bad in (float("nan"), float("inf"), None, "full", True):
            out = MoeRouter("iphone11_4gb").route(
                "code", {"code": 0.9, "security": 0.8}, complexity=0.9,
                battery_pct=bad, prefetch=False)
            self.assertEqual(out["specialists"], [], bad)
            self.assertTrue(out["battery_unknown"], bad)

    def test_nan_ram_budget_rejected(self):
        for bad in (float("nan"), float("inf"), "1400", True):
            with self.assertRaises(ValueError):
                MoeRouter("iphone11_4gb", ram_budget_mb=bad)

    def test_invalid_scores_and_complexity(self):
        out = MoeRouter("iphone11_4gb").route(
            "code", {"code": float("inf"), "security": 0.9},
            complexity=0.9, prefetch=False)
        self.assertEqual(out["specialists"], ["security"])
        self.assertEqual(out["invalid_scores_ignored"], ["code"])
        out = MoeRouter("iphone11_4gb").route(
            "code", {"code": 0.9, "security": 0.8},
            complexity=float("nan"), prefetch=False)
        self.assertEqual(out["specialists"], ["code"])  # no 2nd on NaN
        # finite out-of-range scores clamp, battery clamps
        out = MoeRouter("iphone11_4gb").route(
            "code", {"code": 5.0}, battery_pct=250, prefetch=False)
        self.assertEqual(out["specialists"], ["code"])

    def test_prefetch_respects_energy_budget(self):
        r = MoeRouter("iphone11_4gb")
        out = r.route("code", {"code": 0.9}, energy_budget_units=1.0)
        self.assertEqual(out["specialists"], [])
        self.assertIsNone(out["prefetched"])   # no free prefetch load
        self.assertNotIn("code", out["resident"])
        self.assertLessEqual(out["energy_units"], 1.0)
        # NaN energy budget = shared-only, never unlimited
        out = MoeRouter("iphone11_4gb").route(
            "code", {"code": 0.9}, energy_budget_units=float("nan"))
        self.assertEqual(out["specialists"], [])
        self.assertIsNone(out["prefetched"])

    def test_energy_accounting_honest(self):
        # dropped specialist costs nothing; load energy is included
        r = MoeRouter("iphone11_4gb")
        r.route("phone", {"phone": 0.9}, prefetch=False)
        r.route("security", {"security": 0.9}, prefetch=False)
        out = r.route("game", {"game": 0.95, "code": 0.9},
                      complexity=0.9, prefetch=False)
        self.assertEqual(out["specialists"], ["game"])
        self.assertIn("ram_budget:code", out["degraded"])
        self.assertAlmostEqual(out["compute_energy_units"], 1.0 + 3.2)
        self.assertGreater(out["load_energy_units"], 0)
        self.assertAlmostEqual(
            out["energy_units"],
            out["compute_energy_units"] + out["load_energy_units"],
            places=3)
        # cache hit turn: no load energy
        out2 = r.route("game", {"game": 0.95}, prefetch=False)
        self.assertEqual(out2["load_energy_units"], 0)

    def test_fit_check_before_evicting(self):
        # game+code cannot co-reside on iphone11: code dropped by the
        # pre-check; evictions serve game only, code never half-loads
        r = MoeRouter("iphone11_4gb")
        r.route("phone", {"phone": 0.9}, prefetch=False)
        out = r.route("game", {"game": 0.95, "code": 0.9},
                      complexity=0.9, prefetch=False)
        self.assertEqual(out["specialists"], ["game"])
        self.assertNotIn("code", out["resident"])
        self.assertLessEqual(out["resident_mb"], 1400)

    def test_anti_thrash_alternating_specialists(self):
        r = MoeRouter("iphone11_4gb")
        for i in range(30):
            name = ["game", "media", "code"][i % 3]
            r.route(name, {name: 0.95}, prefetch=False)
        # was 30 loads / 29 evictions before the fix
        self.assertLessEqual(r.loads, 12)
        self.assertLessEqual(r.evictions, 11)

    def test_consecutive_demand_readmits_after_cooldown_block(self):
        r = MoeRouter("iphone11_4gb")
        r.route("game", {"game": 0.95}, prefetch=False)
        r.route("media", {"media": 0.95}, prefetch=False)  # evicts game
        blocked = r.route("game", {"game": 0.95}, prefetch=False)
        self.assertEqual(blocked["specialists"], [])
        self.assertIn("anti_thrash:game", blocked["degraded"])
        again = r.route("game", {"game": 0.95}, prefetch=False)
        self.assertEqual(again["specialists"], ["game"])  # real switch
