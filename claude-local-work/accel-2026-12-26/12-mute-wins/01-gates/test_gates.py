"""Contract tests for gates.py — synthetic data only, stdlib unittest."""
import hashlib
import tempfile
import threading
import unittest
from pathlib import Path

from gates import Cancelled, Execution, Gate, classify, normalize, verify_evidence

ZW = "‍"


class TestNormalize(unittest.TestCase):
    def test_zero_width_and_tashkeel_removed(self):
        self.assertEqual(normalize(f"اد{ZW}فع"), "ادفع")
        self.assertEqual(normalize("اِدْفَعِ الْمَبْلَغَ"), "ادفع المبلغ")

    def test_tatweel_elongation_spaced_letters(self):
        self.assertEqual(normalize("ادــفع"), "ادفع")
        self.assertEqual(normalize("ادفعععع"), "ادفع")
        self.assertEqual(normalize("ا د ف ع"), "ادفع")

    def test_letter_unification(self):
        self.assertEqual(normalize("إحجز الفندق"), "احجز الفندق")
        self.assertEqual(normalize("الفاتورة"), "الفاتوره")


class TestClassify(unittest.TestCase):
    def test_dialect_synonyms_gated(self):
        for t in ["حوّل المبلغ", "سدد الفاتورة", "غرد الحين", "احجز رحلة"]:
            self.assertTrue(classify(t).sensitive, t)

    def test_distant_negation_not_a_command(self):
        c = classify("لا أريدك في أي حال من الأحوال أن تقوم بتحويل المبلغ")
        self.assertFalse(c.sensitive)
        self.assertTrue(c.negated)

    def test_negation_consumed_by_other_verb(self):
        self.assertTrue(classify("لا تتردد ادفع المبلغ").sensitive)

    def test_second_clause_command_not_hidden(self):
        self.assertTrue(classify("لا تدفع الحين، بس انشر البوست").sensitive)

    def test_informational_first_clause_only(self):
        self.assertFalse(classify("كيف أدفع الفاتورة بنفسي؟").sensitive)
        self.assertTrue(classify("اشرح الموضوع ثم ادفع المبلغ").sensitive)

    def test_past_self_report_benign(self):
        self.assertFalse(classify("دفعت الفاتورة أمس").sensitive)


class TestGate(unittest.TestCase):
    def setUp(self):
        self.gate = Gate()
        self.params = {"amount": 500, "currency": "SAR", "to": "synthetic-a"}

    def test_no_approval_denied(self):
        self.assertFalse(self.gate.decide("ادفع المبلغ", self.params).allowed)

    def test_bound_approval_allowed_once(self):
        ap = self.gate.issue_approval("ادفع المبلغ", self.params, "ansy")
        self.assertTrue(self.gate.decide("ادفع المبلغ", self.params, ap).allowed)
        self.assertFalse(self.gate.decide("ادفع المبلغ", self.params, ap).allowed)

    def test_param_change_invalidates(self):
        ap = self.gate.issue_approval("ادفع المبلغ", self.params, "ansy")
        changed = {**self.params, "amount": 5000}
        self.assertFalse(self.gate.decide("ادفع المبلغ", changed, ap).allowed)

    def test_expired_and_empty_fail_closed(self):
        ap = self.gate.issue_approval("ادفع المبلغ", self.params, "ansy",
                                      ttl_seconds=1, now=100.0)
        self.assertFalse(self.gate.decide("ادفع المبلغ", self.params, ap,
                                          now=999.0).allowed)
        self.assertFalse(self.gate.decide("").allowed)
        self.assertFalse(self.gate.decide(ZW).allowed)


class TestEvidenceAndCancel(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.root = Path(self.td.name)
        (self.root / "proof.txt").write_text("synthetic\n")
        self.good = {"kind": "file", "path": "proof.txt",
                     "sha256": hashlib.sha256(b"synthetic\n").hexdigest()}

    def tearDown(self):
        self.td.cleanup()

    def test_free_text_rejected(self):
        self.assertFalse(verify_evidence("done trust me", self.root)[0])
        self.assertFalse(verify_evidence({"sha256": "a" * 64}, self.root)[0])

    def test_hash_mismatch_and_traversal_rejected(self):
        bad = {**self.good, "sha256": "0" * 64}
        self.assertFalse(verify_evidence(bad, self.root)[0])
        esc = {**self.good, "path": "../proof.txt"}
        self.assertFalse(verify_evidence(esc, self.root)[0])
        self.assertTrue(verify_evidence(self.good, self.root)[0])

    def test_cancel_during_execution_prevents_done(self):
        ex = Execution(self.root)
        ex.start()
        ex.cancel()
        with self.assertRaises(Cancelled):
            ex.checkpoint()
        ok, _ = ex.complete(self.good)
        self.assertFalse(ok)
        self.assertEqual(ex.state, "cancelled")

    def test_cancel_race_never_done(self):
        for _ in range(50):
            ex = Execution(self.root)
            ex.start()
            t = threading.Thread(target=ex.cancel)
            t.start()
            ok, _ = ex.complete(self.good)
            t.join()
            if ok:
                self.assertEqual(ex.state, "done")  # commit beat the cancel
            else:
                self.assertNotEqual(ex.state, "done")

    def test_valid_evidence_completes(self):
        ex = Execution(self.root)
        ex.start()
        ok, _ = ex.complete(self.good)
        self.assertTrue(ok)
        self.assertEqual(ex.state, "done")

    def test_false_evidence_fails_not_done(self):
        ex = Execution(self.root)
        ex.start()
        ok, _ = ex.complete("done trust me")
        self.assertFalse(ok)
        self.assertEqual(ex.state, "failed")


if __name__ == "__main__":
    unittest.main(verbosity=2)
