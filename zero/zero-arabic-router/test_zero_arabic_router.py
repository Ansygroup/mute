"""Tests for zero_arabic_router. Synthetic data only."""
import unittest

from synthetic_cases import CASES, EDGE_CASES
from zero_arabic_router import ACKS, DERIVATIVES, ArabicRouter, \
    normalize_arabic, route_arabic


class NormaliseTests(unittest.TestCase):
    def test_diacritics_removed(self):
        self.assertEqual(normalize_arabic("كَلِمَةُ الْمُرُور"),
                         "كلمه المرور")

    def test_tatweel_removed(self):
        self.assertEqual(normalize_arabic("كلمـــة المرور"), "كلمه المرور")

    def test_alef_variants(self):
        self.assertEqual(normalize_arabic("أ إ آ ٱ"), "ا ا ا ا")

    def test_ya_and_ta_marbuta_variants(self):
        self.assertEqual(normalize_arabic("على المدرسة"), "علي المدرسه")

    def test_hamza_variants(self):
        self.assertEqual(normalize_arabic("شيء مسؤول"), "شي مسوول")

    def test_elongation_collapsed(self):
        self.assertEqual(normalize_arabic("سلاااام"), "سلام")

    def test_arabic_indic_digits(self):
        self.assertEqual(normalize_arabic("٢٤ ساعة"), "24 ساعه")

    def test_gulf_dialect_canonicalised(self):
        self.assertEqual(normalize_arabic("شنو تبغى الحين"),
                         "ايش تبغي الحين")

    def test_egyptian_dialect_canonicalised(self):
        self.assertEqual(normalize_arabic("عايز كده دلوقتي"),
                         "ابغي كذا الحين")

    def test_msa_dialect_canonicalised(self):
        self.assertEqual(normalize_arabic("أريد الآن"), "ابغي الحين")

    def test_arabic_punctuation_not_stuck_to_word(self):
        self.assertEqual(normalize_arabic("لعبه؟"), "لعبه")

    def test_empty_and_none(self):
        self.assertEqual(normalize_arabic(""), "")
        self.assertEqual(normalize_arabic(None), "")


class RouteTests(unittest.TestCase):
    def setUp(self):
        self.r = ArabicRouter()

    def test_gulf_security(self):
        out = self.r.route("ابغى احمي كلمه المرور حقتي")
        self.assertEqual(out["primary"], "security")
        self.assertFalse(out["escalate_big"])

    def test_egyptian_phone(self):
        self.assertEqual(self.r.route("موبايلي بطاريته بتخلص")["primary"],
                         "phone")

    def test_msa_with_diacritics_routes_same(self):
        plain = self.r.route("اريد حماية كلمة المرور")
        fancy = self.r.route("أُرِيدُ حِمَايَةَ كَلِمَةِ الْمُرُورـــ")
        self.assertEqual(plain["primary"], fancy["primary"])

    def test_arabizi_code(self):
        self.assertEqual(self.r.route("3andy bug fe code python")
                         ["primary"], "code")

    def test_arabizi_game(self):
        self.assertEqual(self.r.route("3ayez le3ba feeha wa7sh")
                         ["primary"], "game")

    def test_possessive_ta_marbuta(self):
        self.assertEqual(self.r.route("بطاريتي تخلص بسرعه")["primary"],
                         "phone")

    def test_definite_article_and_clitics(self):
        self.assertEqual(self.r.route("والكود فيه خطا")["primary"], "code")

    def test_secondary_reported(self):
        out = self.r.route("ابغى كود امن يحمي كلمه المرور")
        self.assertEqual(out["primary"], "security")
        self.assertEqual(out["secondary"], "code")

    def test_unknown_escalates_to_big_zero(self):
        out = self.r.route("ابغى الشي ذاك")
        self.assertTrue(out["escalate_big"])
        self.assertIn("no_keyword_evidence", out["escalation_reasons"])

    def test_ambiguous_tie_escalates(self):
        out = self.r.route("لعبه ولا فيلم؟")
        self.assertTrue(out["escalate_big"])
        self.assertIn("ambiguous_between_derivatives",
                      out["escalation_reasons"])

    def test_weak_only_escalates(self):
        self.assertTrue(self.r.route("حلل هذا")["escalate_big"])

    def test_mixed_language_ambiguity_escalates(self):
        out = self.r.route("please fix this thing بسرعه")
        self.assertTrue(out["mixed_language"])
        self.assertTrue(out["escalate_big"])

    def test_mixed_but_clear_does_not_escalate(self):
        out = self.r.route("research هذا الموضوع بسرعه")
        self.assertEqual(out["primary"], "research")
        self.assertFalse(out["escalate_big"])

    def test_empty_escalates(self):
        self.assertTrue(self.r.route("")["escalate_big"])
        self.assertTrue(self.r.route(None)["escalate_big"])

    def test_long_request_escalates(self):
        out = self.r.route("كود " * 61)
        self.assertTrue(out["escalate_big"])
        self.assertIn("long_complex_request", out["escalation_reasons"])

    def test_primary_always_a_derivative(self):
        for text, _, _ in CASES:
            self.assertIn(self.r.route(text)["primary"], DERIVATIVES)

    def test_visible_model_is_only_zero(self):
        self.assertEqual(route_arabic("هلا")["visible_model"], "Zero")


class AckAndDialectTests(unittest.TestCase):
    def setUp(self):
        self.r = ArabicRouter()

    def test_ack_never_claims_completion(self):
        banned = ("خلصت", "تم الانتهاء", "انتهيت", "سويتها", "أنجزت")
        for pool in ACKS.values():
            for ack in pool:
                for word in banned:
                    self.assertNotIn(word, ack)

    def test_ack_varies_and_does_not_repeat(self):
        acks = [self.r.route("ابغى كود بايثون")["ack"] for _ in range(6)]
        for first, second in zip(acks, acks[1:]):
            self.assertNotEqual(first, second)
        self.assertGreater(len(set(acks)), 1)

    def test_escalation_ack_used_when_escalating(self):
        out = self.r.route("شي ما ادري وش هو")
        self.assertIn(out["ack"], ACKS["escalate"])

    def test_dialect_hints(self):
        self.assertEqual(self.r.dialect_hint("ابغى اشوفه الحين"), "gulf")
        self.assertEqual(self.r.dialect_hint("عايز اشوفه دلوقتي"),
                         "egyptian")
        self.assertEqual(self.r.dialect_hint("أريد أن أراه الآن"), "msa")
        self.assertEqual(self.r.dialect_hint("3ayez ashofo delwa2ty"),
                         "arabizi")


class SyntheticSetTests(unittest.TestCase):
    def test_set_size_and_balance(self):
        self.assertGreaterEqual(len(CASES), 120)
        dialects = {d for _, d, _ in CASES}
        self.assertEqual(dialects, {"gulf", "egyptian", "msa", "arabizi"})
        for dialect in dialects:
            self.assertEqual(
                sum(1 for _, d, _ in CASES if d == dialect), 36)

    def test_synthetic_accuracy_floor(self):
        # Synthetic-set consistency only -- not real-user quality.
        r = ArabicRouter()
        correct = sum(r.route(t)["primary"] == e for t, _, e in CASES)
        self.assertGreaterEqual(correct / len(CASES), 0.95)

    def test_edge_escalation_decisions(self):
        r = ArabicRouter()
        for text, expected in EDGE_CASES:
            self.assertEqual(r.route(text)["escalate_big"], expected, text)


if __name__ == "__main__":
    unittest.main()
