"""Synthetic tests for router.py — deterministic, offline, stdlib only.
Run: python3 -m unittest test_router -v
"""
import unittest

from router import (Budget, ContentCache, Protected, Router, Task,
                    assemble_context, classify, run_rule)


def simple_task(i=0, **kw):
    # Ambiguous on purpose (no known label) so the keyword rule abstains
    # and the small model is the tier under test.
    return Task("auto", f"classify ticket {i} miscellaneous request",
                snippets=("miscellaneous request classify guidance " * 8,
                          "garden soil watering tomatoes basil " * 8), **kw)


def complex_task(i=0, **kw):
    return Task("auto", f"judge and compare alpha{i} versus beta{i} tradeoff",
                snippets=(f"alpha{i} beta{i} tradeoff compare evidence " * 8,
                          "kitchen recipe simmer garlic onion " * 8), **kw)


class TestCache(unittest.TestCase):
    def test_hit_costs_zero_calls(self):
        r = Router()
        first, second = r.route(simple_task()), r.route(simple_task())
        self.assertEqual(first.tier, "small")
        self.assertEqual(second.tier, "cache")
        self.assertTrue(second.cache_hit)
        self.assertEqual(second.context_bytes, 0)
        self.assertEqual(r.small.calls, 1)  # second copy never reached a model

    def test_dep_version_bump_is_a_miss(self):
        r = Router()
        r.route(simple_task(deps=(("taxonomy", "v3"),)))
        bumped = r.route(simple_task(deps=(("taxonomy", "v4"),)))
        self.assertEqual(bumped.tier, "small")  # not served stale from cache
        self.assertEqual(r.small.calls, 2)

    def test_invalidate_by_tag_and_dep(self):
        r = Router()
        r.route(simple_task(1, tags=("tickets",), deps=(("taxonomy", "v3"),)))
        r.route(complex_task(1, tags=("decisions",), deps=(("policy", "v9"),)))
        self.assertEqual(r.cache.invalidate_tag("tickets"), 1)
        self.assertEqual(r.cache.invalidate_dep("policy"), 1)
        self.assertEqual(len(r.cache), 0)
        self.assertEqual(r.route(simple_task(1, tags=("tickets",))).tier, "small")

    def test_ttl_expiry_with_injected_clock(self):
        now = [1000.0]
        cache = ContentCache(ttl_seconds=60, clock=lambda: now[0])
        r = Router(cache=cache)
        r.route(simple_task())
        now[0] += 61
        self.assertEqual(r.route(simple_task()).tier, "small")  # expired -> miss
        self.assertEqual(r.small.calls, 2)

    def test_lru_bounds_entries_and_bytes(self):
        cache = ContentCache(max_entries=3, max_bytes=10_000)
        r = Router(cache=cache)
        for i in range(6):
            r.route(simple_task(i))
        self.assertLessEqual(len(cache), 3)
        self.assertGreaterEqual(cache.evictions, 3)

    def test_oversized_entry_never_stored(self):
        cache = ContentCache(max_bytes=4)
        cache.put("k", "x" * 100, "small", frozenset(), frozenset())
        self.assertEqual(len(cache), 0)


class TestRules(unittest.TestCase):
    def test_rules_use_no_model(self):
        r = Router()
        cases = [
            (Task("calc", "(2 + 3) * 4"), "20"),
            (Task("template", "Hi $name", fields=(("name", "Ansy"),)), "Hi Ansy"),
            (Task("format_list", "a\nb"), "- a\n- b"),
            (Task("lookup", "k", table=(("k", "v"),)), "v"),
        ]
        for task, expected in cases:
            result = r.route(task)
            self.assertEqual((result.tier, result.output), ("rule", expected))
        self.assertEqual(r.small.calls + r.big.calls, 0)

    def test_calc_rejects_code(self):
        r = Router()
        for expr in ("__import__('os')", "open('x')", "1; 2", "x + 1"):
            result = r.route(Task("calc", expr))
            self.assertEqual(result.tier, "denied", expr)
        self.assertEqual(r.small.calls + r.big.calls, 0)

    def test_lookup_miss_falls_through_to_small(self):
        r = Router()
        result = r.route(Task("lookup", "absent", table=(("k", "v"),)))
        self.assertIn(result.tier, ("small", "big"))
        self.assertEqual(run_rule(Task("lookup", "absent")), None)


class TestRouting(unittest.TestCase):
    def test_simple_goes_small_complex_goes_big_exactly_once(self):
        r = Router()
        self.assertEqual(r.route(simple_task()).tier, "small")
        self.assertEqual(r.route(complex_task()).tier, "big")
        self.assertEqual((r.small.calls, r.big.calls), (1, 1))  # no chain/retry

    def test_classify_reasons_are_explainable(self):
        self.assertEqual(classify(simple_task())[0], "small")
        tier, reason = classify(complex_task())
        self.assertEqual(tier, "big")
        self.assertIn("judge", reason)

    def test_context_selects_relevant_and_dedupes(self):
        relevant = "billing refund ticket classify guidance " * 8
        task = Task("auto", "classify ticket billing refund",
                    snippets=(relevant, relevant,
                              "garden soil watering tomatoes basil " * 8))
        ctx = assemble_context(task, "small")
        self.assertEqual(ctx.count("CONTEXT:"), 1)  # dupe dropped, irrelevant dropped
        self.assertNotIn("garden", ctx)

    def test_nonprotected_snippet_is_capped(self):
        task = Task("auto", "classify billing",
                    snippets=("billing " * 500,))
        ctx = assemble_context(task, "small", snippet_cap_bytes=100)
        self.assertIn("[truncated]", ctx)
        self.assertLess(len(ctx.encode()), 300)


class TestProtected(unittest.TestCase):
    APPROVAL = "APPROVAL verbatim — do not alter: " + "exact wording! " * 60

    def _task(self):
        return complex_task(7, protected=(
            Protected("approval", "appr-1", self.APPROVAL),))

    def test_protected_passes_byte_for_byte(self):
        r = Router()
        r.route(self._task())
        self.assertIn(self.APPROVAL, r.big.contexts[-1])  # >400B, uncapped

    def test_protected_bypasses_cache_read_and_write(self):
        r = Router()
        first, second = r.route(self._task()), r.route(self._task())
        self.assertEqual((first.tier, second.tier), ("big", "big"))
        self.assertEqual(r.big.calls, 2)          # repeat not served from cache
        self.assertEqual(len(r.cache), 0)         # nothing stored
        for output in r.cache.dump_outputs():
            self.assertNotIn(self.APPROVAL, output)

    def test_unknown_protected_kind_rejected(self):
        with self.assertRaises(ValueError):
            Protected("secret", "x", "y")


class TestAbstainingRuleAndBatch(unittest.TestCase):
    def test_keyword_rule_fires_only_when_unambiguous(self):
        r = Router()
        clear = r.route(Task("auto", "classify ticket billing refund"))
        self.assertEqual((clear.tier, clear.output), ("rule", "label:billing"))
        ambiguous = r.route(Task("auto", "classify ticket billing bug report"))
        self.assertEqual(ambiguous.tier, "small")  # two labels -> abstain
        unknown = r.route(Task("auto", "classify ticket miscellaneous thing"))
        self.assertEqual(unknown.tier, "small")    # zero labels -> abstain
        self.assertEqual(r.big.calls, 0)

    def test_batch_amortises_and_dedupes(self):
        r = Router()
        tasks = [complex_task(i) for i in range(4)] + [complex_task(0)]
        results = r.route_batch(tasks)
        self.assertEqual(r.big.calls, 1)  # 4 unique judgments, one big call
        self.assertEqual([x.tier for x in results],
                         ["big", "big", "big", "big", "cache"])
        self.assertTrue(all(x.output for x in results))

    def test_batch_small_and_protected_never_batched(self):
        r = Router()
        protected = complex_task(9, protected=(
            Protected("user_text", "u1", "verbatim user words " * 30),))
        results = r.route_batch(
            [simple_task(i) for i in range(4)] + [protected, protected])
        self.assertEqual(r.small.calls, 1)   # 4 simple in one small call
        self.assertEqual(r.big.calls, 2)     # protected: individual, no dedupe
        self.assertEqual([x.tier for x in results[-2:]], ["big", "big"])
        self.assertIn("verbatim user words " * 30, r.big.contexts[-1])

    def test_batch_budget_denial_is_all_or_nothing(self):
        r = Router(budget=Budget(max_calls=0, max_big_calls=0,
                                 max_context_bytes=10 ** 6))
        results = r.route_batch([complex_task(i) for i in range(3)])
        self.assertEqual([x.tier for x in results], ["denied"] * 3)
        self.assertEqual(r.big.calls, 0)


class TestBudgetFailClosed(unittest.TestCase):
    def test_big_call_budget_denies_without_calling(self):
        r = Router(budget=Budget(max_calls=10, max_big_calls=1,
                                 max_context_bytes=10 ** 6))
        self.assertEqual(r.route(complex_task(1)).tier, "big")
        denied = r.route(complex_task(2))
        self.assertEqual(denied.tier, "denied")
        self.assertIn("fail-closed", denied.reason)
        self.assertEqual(r.big.calls, 1)  # denial made no call

    def test_context_byte_budget_denies_before_call(self):
        r = Router(budget=Budget(max_context_bytes=10))
        self.assertEqual(r.route(simple_task()).tier, "denied")
        self.assertEqual(r.small.calls, 0)

    def test_protected_over_budget_denied_not_compressed(self):
        # The only way to fit would be truncating the approval — forbidden.
        # Correct behaviour: deny, call nothing.
        task = complex_task(3, protected=(
            Protected("evidence", "ev-1", "evidence " * 200),))
        r = Router(budget=Budget(max_context_bytes=500))
        result = r.route(task)
        self.assertEqual(result.tier, "denied")
        self.assertEqual(r.big.calls, 0)

    def test_cache_and_rules_survive_exhausted_budget(self):
        r = Router(budget=Budget(max_calls=1, max_big_calls=1,
                                 max_context_bytes=10 ** 6))
        r.route(simple_task())                       # spends the one call
        self.assertEqual(r.route(simple_task()).tier, "cache")   # free
        self.assertEqual(r.route(Task("calc", "1+1")).output, "2")  # free
        self.assertEqual(r.route(simple_task(99)).tier, "denied")


if __name__ == "__main__":
    unittest.main()
