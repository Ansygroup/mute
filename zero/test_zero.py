"""Held-out tests for the Zero memory slice and measurement gate.

Denominators are explicit. Arabic, dialect, and English cases; blank and
noise controls must return nothing instead of guessing.
"""
import unittest

from measure_gate import dedupe_baseline, dedupe_candidate, run_gate
from memory import Fact, Memory


def seed():
    m = Memory()
    rows = [
        ("f1", "ميوت", "يعمل على", "الهاتف", 2026, None),
        ("f2", "الهاتف", "نوعه", "آيفون", 2026, None),
        ("f3", "المدير", "كان", "أحمد", 2021, 2023),
        ("f4", "المدير", "صار", "سارة", 2023, None),
        ("f5", "Mute", "runs on", "Windows", 2026, None),
        ("f6", "ابغى", "يعني", "أريد", 2026, None),
    ]
    for fid, s, p, o, vf, vt in rows:
        m.add(Fact(fid, s, p, o, source="test", confidence=0.9,
                   valid_from=vf, valid_to=vt, recorded_at=2026))
    return m


class MemoryTests(unittest.TestCase):
    def test_bridge_two_facts_top5(self):
        hits = seed().search(["ميوت"], top=5)
        ids = [f.fid for f in hits]
        self.assertIn("f1", ids)
        self.assertIn("f2", ids)  # spreading activation bridge

    def test_bitemporal_as_of(self):
        m = seed()
        old = [f.obj for f in m.search(["المدير"], as_of_valid=2021)]
        new = [f.obj for f in m.search(["المدير"], as_of_valid=2026)]
        self.assertIn("أحمد", old)
        self.assertNotIn("سارة", old)
        self.assertIn("سارة", new)

    def test_branch_never_locks_main(self):
        m = seed()
        m.fork("plan")
        m.add(Fact("f1", "ميوت", "يعمل على", "القمر", source="branch",
                   confidence=0.5, recorded_at=2026), branch="plan")
        self.assertEqual(m.facts["f1"].obj, "الهاتف")
        with self.assertRaises(PermissionError):
            m.apply_merge("plan", approved_by_owner=False)
        moved = m.apply_merge("plan", approved_by_owner=True)
        self.assertEqual(moved, [])  # overwrite of main refused
        self.assertEqual(m.facts["f1"].obj, "الهاتف")

    def test_forget_real_and_defaults_off(self):
        m = seed()
        self.assertFalse(m.facts["f1"].share)
        self.assertFalse(m.facts["f1"].train)
        removed = m.forget("الهاتف")
        self.assertEqual(removed, 2)
        self.assertEqual(m.search(["الهاتف"]), [])

    def test_blank_and_noise_controls(self):
        m = seed()
        self.assertEqual(m.search([]), [])
        self.assertEqual(m.search([""]), [])
        self.assertEqual(m.search(["zxqwv-nonsense"]), [])

    def test_secret_never_shares(self):
        m = Memory()
        with self.assertRaises(ValueError):
            m.add(Fact("s1", "x", "y", "z", source="t", confidence=1.0,
                       privacy="secret", share=True))


class GateTests(unittest.TestCase):
    def test_equivalence_recorded_edge_held_out(self):
        recorded = [["a", "b", "a"], ["ميوت", "زيرو", "ميوت"]]
        edge = [[], [""], ["x"]]
        held_out = [["ابغى", "أريد", "ابغى", "دلوقتي"], list("aabca")]
        for case in recorded + edge + held_out:
            self.assertEqual(dedupe_baseline(case), dedupe_candidate(case))

    def test_gate_activates_only_identical_and_faster(self):
        bench = [f"line-{i % 300}" for i in range(3000)]
        result = run_gate([["a", "a"]], [[]], [["b", "b", "c"]], bench, runs=15)
        self.assertEqual(result["identical"], result["cases"])
        self.assertTrue(result["activate"])


if __name__ == "__main__":
    unittest.main()
