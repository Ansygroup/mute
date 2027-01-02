"""Dev unit tests (separate from held-out cases). Run: python3 -m unittest test_tongue_gate"""
import unittest
from tongue_gate import GateInput, evaluate, SPEAK_NOW, HOLD, NEVER_SPEAK, STOPPED, TEXT_ONLY


class TongueGate(unittest.TestCase):
    def test_gulf_speaks(self):
        r = evaluate(GateInput("طيب، أبدأ الحين.", expected_dialect="gulf"))
        self.assertEqual(r.decision, SPEAK_NOW); self.assertEqual(r.dialect_hint, "gulf")

    def test_egyptian_speaks(self):
        r = evaluate(GateInput("كده تمام، هبدأ دلوقتي.", expected_dialect="egyptian"))
        self.assertEqual(r.decision, SPEAK_NOW)

    def test_msa_soft_when_gulf_expected(self):
        r = evaluate(GateInput("سأبدأ العمل الآن.", expected_dialect="gulf"))
        self.assertEqual(r.decision, SPEAK_NOW)

    def test_incomplete_holds(self):
        self.assertEqual(evaluate(GateInput("تمام، أبدأ في")).decision, HOLD)

    def test_stop_wins_over_secret_and_complete(self):
        r = evaluate(GateInput("تمام.", stop=True)); self.assertEqual(r.decision, STOPPED)

    def test_secret_never_speaks(self):
        r = evaluate(GateInput("رمز التحقق: 112233", is_final=True))
        self.assertEqual(r.decision, NEVER_SPEAK); self.assertEqual(r.spoken_text, "")

    def test_completion_needs_evidence(self):
        self.assertEqual(evaluate(GateInput("تم الرفع.")).decision, HOLD)
        self.assertEqual(evaluate(GateInput("تم الرفع.", has_evidence=True)).decision, SPEAK_NOW)

    def test_url_not_spoken(self):
        r = evaluate(GateInput("شوف التفاصيل هنا https://example.com/x وبعدين أكمل."))
        self.assertEqual(r.decision, SPEAK_NOW); self.assertNotIn("http", r.spoken_text)

    def test_language_mismatch_holds(self):
        self.assertEqual(evaluate(GateInput("Okay, starting now.", expected_lang="ar")).decision, HOLD)

    def test_rollback_flag_holds(self):
        self.assertEqual(evaluate(GateInput("تمام، أبدأ.", enabled=False)).decision, HOLD)

    def test_code_text_only(self):
        self.assertEqual(evaluate(GateInput("شغل `build.py` أول.", expected_lang="ar")).decision, TEXT_ONLY)

    def test_only_first_sentence_spoken(self):
        r = evaluate(GateInput("تمام، أبدأ الحين. وبعدها أراجع كل شيء بالتفصيل."))
        self.assertEqual(r.spoken_text, "تمام، أبدأ الحين.")


if __name__ == "__main__":
    unittest.main()
