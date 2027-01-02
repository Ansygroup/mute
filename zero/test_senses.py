"""Held-out tests for the original Zero six-sense frame."""
import unittest

from senses import (
    Observation,
    SenseFrame,
    ear_gate,
    eye_layers,
    tongue_plan,
    touch_plan,
)


class SenseTests(unittest.TestCase):
    def test_six_senses_no_nose(self):
        for sense in ("ear", "eye", "tongue", "touch", "context", "memory"):
            self.assertEqual(Observation(sense, "x").sense, sense)
        with self.assertRaises(ValueError):
            Observation("nose", "smell")

    def test_pack_drops_secret_weak_and_budget(self):
        frame = SenseFrame(budget_chars=80)
        frame.add(Observation("eye", "screen", "settings button", 0.9))
        frame.add(Observation("memory", "fact", "private value", 0.99,
                              privacy="secret"))
        frame.add(Observation("ear", "speech", "noise", 0.1))
        frame.add(Observation("context", "file", "x" * 200, 0.8))
        packed = frame.pack()
        self.assertIn("settings button", packed["context"])
        self.assertNotIn("private value", packed["context"])
        self.assertEqual(len(packed["dropped"]), 3)

    def test_decide_silence_people_confirm_execute_escalate(self):
        self.assertEqual(SenseFrame().decide()["decision"], "silence")
        people = SenseFrame([Observation(
            "ear", "speech", "hello", 0.9, directed_at_mute=False)])
        self.assertEqual(people.decide()["decision"], "silence")
        touch = SenseFrame([Observation("touch", "tap", "", 0.9)])
        self.assertEqual(touch.decide()["decision"], "confirm")
        strong = SenseFrame([
            Observation("ear", "speech", "افتح", 0.9, directed_at_mute=True),
            Observation("eye", "screen", "button", 0.8, element_id="b1"),
        ])
        result = strong.decide()
        self.assertEqual(result["decision"], "execute")
        self.assertEqual(result["agents"], ["ear-agent", "eye-agent"])
        weak = SenseFrame([Observation("eye", "screen", "blur", 0.4)])
        self.assertEqual(weak.decide()["decision"], "escalate")

    def test_eye_layers_stop_local_first(self):
        weak = Observation("eye", "tree", "", 0.4)
        strong = Observation("eye", "ocr", "Settings", 0.9)
        vision = Observation("eye", "vision", "Settings", 0.99)
        result = eye_layers(weak, None, strong, None, vision)
        self.assertEqual(result["layer"], "local-ocr")
        self.assertFalse(result["escalated"])
        self.assertEqual(
            eye_layers(weak, None, None, None, None)["layer"], "escalate")

    def test_ear_tongue_touch_gates(self):
        self.assertEqual(ear_gate(False, True, 1)["mic"], "off")
        self.assertEqual(ear_gate(True, False, 1)["decision"], "silence")
        self.assertEqual(ear_gate(True, True, 0.9)["decision"], "execute")
        plan = tongue_plan("مرحبا أنسي. كيفك؟", "ar")
        self.assertEqual(plan["first_sentence"], "مرحبا أنسي")
        self.assertTrue(plan["interruptible"])
        self.assertEqual(touch_plan(None, "tap", True)["decision"], "confirm")
        self.assertEqual(touch_plan("b1", "tap", False)["decision"], "verify")
        self.assertEqual(touch_plan("b1", "tap", True)["decision"], "execute")

    def test_arabic_dialect_english_denominator(self):
        cases = [
            ("ear", "اسمعني باللهجة المصرية", "ar-EG"),
            ("ear", "listen in English", "en"),
            ("eye", "شوف الشاشة", None),
            ("tongue", "تكلم عربي", "ar"),
            ("touch", "اضغط الزر", None),
            ("memory", "افتكر التصميم", None),
            ("context", "لخص الملف", None),
            ("eye", "see the screen", None),
        ]
        frame = SenseFrame()
        for sense, text, dialect in cases:
            frame.add(Observation(sense, "case", text, 0.9, dialect=dialect,
                                  directed_at_mute=True,
                                  element_id="e1" if sense == "touch" else None))
        self.assertEqual(len(frame.observations), 8)
        self.assertEqual(frame.decide()["decision"], "execute")


if __name__ == "__main__":
    unittest.main()
