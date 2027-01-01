"""Contract tests. Denominator is reported by measure.py via unittest."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from zero_media_adapter import (  # noqa: E402
    FORMATS, Capability, ConsentError, ConsentGate, Platform,
    builtin_adapters, detect_capabilities, detect_format, fallback_chain,
    intake_file, language_match_score, normalize_language_tag,
    parse_language_tag, plan_output, run_speech_in, run_speech_out,
    run_vision, select_adapter,
)
from zero_media_adapter.synthetic import synthetic_samples  # noqa: E402

FULL_ENV = {
    "vision_ocr": True, "vision_label": True, "speech_in": True,
    "speech_out": True, "camera": True, "mic": True, "realtime": True,
    "languages": ("en-US", "ar-EG", "zh-Hant-TW", "es-419"),
}


def env_for(platform):
    return {"platform": platform, **FULL_ENV}


class FormatDetectionTests(unittest.TestCase):
    def test_every_listed_format_detected_with_hint(self):
        samples = synthetic_samples()
        self.assertEqual(set(samples), set(FORMATS))
        self.assertEqual(len(FORMATS), 15)
        for fmt, (data, hint) in samples.items():
            with self.subTest(fmt=fmt):
                self.assertEqual(detect_format(data, hint).format, fmt)

    def test_every_listed_format_detected_without_hint(self):
        for fmt, (data, _hint) in synthetic_samples().items():
            with self.subTest(fmt=fmt):
                self.assertEqual(detect_format(data).format, fmt)

    def test_magic_outranks_wrong_hint(self):
        data, _ = synthetic_samples()["png"]
        self.assertEqual(detect_format(data, "lying.txt").format, "png")
        data, _ = synthetic_samples()["pdf"]
        self.assertEqual(detect_format(data, "lying.jpg").format, "pdf")

    def test_docx_xlsx_pptx_not_collapsed_to_zip(self):
        samples = synthetic_samples()
        for fmt in ("docx", "xlsx", "pptx", "zip"):
            self.assertEqual(detect_format(samples[fmt][0]).format, fmt)

    def test_variants(self):
        cases = [
            (b"\xff\xfb\x90\x00" + b"\x00" * 8, None, "mp3"),   # frame sync
            (b"\xef\xbb\xbfhello\n", None, "txt"),               # BOM
            (b"[1, 2, 3]", None, "json"),
            (b"a,b\n1,2\n", None, "csv"),
            (b"plain words only\n", "x.py", "code"),             # hint tiebreak
            (b"function go() { return 1; }\n", None, "code"),
            (b"", "x.png", "png"),                               # empty+hint
            (b"", None, "unknown"),
            (b"\x01\x02\x03\x04\x05", None, "unknown"),          # binary
            (b"{not json", None, "txt"),                         # bad json
        ]
        for data, hint, expected in cases:
            with self.subTest(expected=expected, hint=hint):
                self.assertEqual(detect_format(data, hint).format, expected)

    def test_intake_routes_all_and_degrades_unknown(self):
        for fmt, (data, hint) in synthetic_samples().items():
            result = intake_file(data, hint)
            self.assertEqual(result.status, "ok", fmt)
            self.assertEqual(result.detection.format, fmt)
        self.assertEqual(intake_file(b"\x01\x02\x03").status, "degraded")

    def test_output_plans_honest_about_encoders(self):
        for fmt in FORMATS:
            plan = plan_output(fmt)
            self.assertEqual(plan.needs_encoder,
                             fmt not in ("txt", "json", "csv", "code"), fmt)
        with self.assertRaises(ValueError):
            plan_output("exe")


class LanguageTests(unittest.TestCase):
    def test_normalization_global_tags(self):
        cases = {
            "en-us": "en-US", "AR_eg": "ar-EG", "zh-hant-tw": "zh-Hant-TW",
            "es-419": "es-419", "pt-BR": "pt-BR", "und": "und",
            "de": "de", "hi-IN": "hi-IN", "sw-KE": "sw-KE",
        }
        for raw, expected in cases.items():
            self.assertEqual(normalize_language_tag(raw), expected, raw)

    def test_malformed_tags_rejected(self):
        for raw in ("", "e", "en-", "123", "en_US_POSIX_EXTRA_LONG_X",
                    "en--US", "-en"):
            with self.assertRaises(ValueError, msg=raw):
                parse_language_tag(raw)

    def test_fallback_chains(self):
        self.assertEqual(fallback_chain("zh-Hant-TW"),
                         ("zh-Hant-TW", "zh-Hant", "zh", "en"))
        self.assertEqual(fallback_chain("ar-EG"), ("ar-EG", "ar", "en"))
        self.assertEqual(fallback_chain("en-US"), ("en-US", "en"))

    def test_rtl_and_match_scores(self):
        self.assertTrue(parse_language_tag("ar-EG").is_rtl)
        self.assertFalse(parse_language_tag("en-US").is_rtl)
        offered = ("ar-EG", "zh-Hant", "en")
        self.assertEqual(language_match_score("ar-EG", offered), 20)
        self.assertEqual(language_match_score("zh-Hant-TW", offered), 12)
        self.assertEqual(language_match_score("ar-SA", offered), 8)
        self.assertEqual(language_match_score("fr-FR", offered), 0)


class ConsentTests(unittest.TestCase):
    def test_no_grant_no_capture(self):
        gate = ConsentGate()
        with self.assertRaises(ConsentError):
            gate.require("camera", now=100.0)

    def test_scoped_grant_does_not_cross(self):
        gate = ConsentGate()
        gate.grant("camera", ttl_seconds=60, now=100.0)
        self.assertTrue(gate.allowed("camera", now=110.0))
        self.assertFalse(gate.allowed("mic", now=110.0))

    def test_combined_grant_covers_both(self):
        gate = ConsentGate()
        gate.grant("camera+mic", ttl_seconds=60, now=0.0)
        self.assertTrue(gate.allowed("camera", now=1.0))
        self.assertTrue(gate.allowed("mic", now=1.0))

    def test_expiry_and_revoke(self):
        gate = ConsentGate()
        gate.grant("mic", ttl_seconds=10, now=0.0)
        self.assertFalse(gate.allowed("mic", now=10.0))
        gate.grant("mic", ttl_seconds=100, now=0.0)
        self.assertEqual(gate.revoke("mic", now=1.0), 2)
        self.assertFalse(gate.allowed("mic", now=2.0))

    def test_audit_records_refusal_without_media(self):
        gate = ConsentGate()
        with self.assertRaises(ConsentError):
            gate.require("mic", now=5.0)
        self.assertEqual(gate.audit[-1]["event"], "refused")


class CapabilityAndSelectionTests(unittest.TestCase):
    def test_each_platform_selects_its_own_adapter(self):
        expected = {
            "apple": "apple-vision-speech",
            "android": "android-vision-speech",
            "windows": "windows-vision-speech",
            "linux": "linux-local-runtime",
            "web": "web-speech-capture",
        }
        for platform, name in expected.items():
            with self.subTest(platform=platform):
                adapters = builtin_adapters(env_for(platform))
                sel = select_adapter(
                    adapters, platform=Platform(platform),
                    required=frozenset({Capability.VISION_OCR,
                                        Capability.SPEECH_IN,
                                        Capability.REALTIME}),
                    language="ar-EG", format_in="png", format_out="mp3")
                self.assertEqual(sel.adapter.descriptor.name, name)
                self.assertFalse(sel.fallback_used)
                self.assertEqual(sel.missing, frozenset())

    def test_unknown_platform_falls_back_honestly(self):
        adapters = builtin_adapters({"platform": "toaster", **FULL_ENV})
        sel = select_adapter(
            adapters, platform=Platform.UNKNOWN,
            required=frozenset({Capability.VISION_OCR}))
        self.assertEqual(sel.adapter.descriptor.name, "fallback-text-file")
        self.assertTrue(sel.fallback_used)
        self.assertEqual(sel.missing, frozenset({Capability.VISION_OCR}))

    def test_missing_platform_service_falls_back(self):
        # Env declares no platform at all.
        adapters = builtin_adapters({})
        sel = select_adapter(
            adapters, platform=Platform.APPLE,
            required=frozenset({Capability.FILE_INTAKE}))
        self.assertEqual(sel.adapter.descriptor.name, "fallback-text-file")
        self.assertEqual(sel.satisfied,
                         frozenset({Capability.FILE_INTAKE}))

    def test_partial_capabilities_report_missing_exactly(self):
        env = {"platform": "linux", "vision_ocr": True,
               "languages": ("en",)}
        adapters = builtin_adapters(env)
        sel = select_adapter(
            adapters, platform=Platform.LINUX,
            required=frozenset({Capability.VISION_OCR,
                                Capability.SPEECH_IN}))
        self.assertEqual(sel.adapter.descriptor.name, "linux-local-runtime")
        self.assertEqual(sel.missing, frozenset({Capability.SPEECH_IN}))
        self.assertTrue(sel.fallback_used)

    def test_capability_detection_unknown_platform_distrusts_senses(self):
        report = detect_capabilities({"platform": "???", **FULL_ENV})
        self.assertIs(report.platform, Platform.UNKNOWN)
        self.assertNotIn(Capability.VISION_OCR, report.capabilities)
        self.assertIn(Capability.FILE_INTAKE, report.capabilities)

    def test_language_preference_breaks_ties(self):
        adapters = builtin_adapters(env_for("web"))
        sel = select_adapter(adapters, platform=Platform.WEB,
                             language="zh-Hant-TW")
        self.assertIn("language_score=20", sel.reasons)


class CaptureContractTests(unittest.TestCase):
    def setUp(self):
        self.adapters = builtin_adapters(env_for("apple"))
        self.apple = self.adapters[0]
        self.fallback = self.adapters[-1]
        self.png = synthetic_samples()["png"][0]
        self.mp3 = synthetic_samples()["mp3"][0]

    def test_live_camera_refused_without_consent(self):
        result = run_vision(self.apple, self.png, source="camera")
        self.assertEqual(result.status, "refused")
        gate = ConsentGate()
        result = run_vision(self.apple, self.png, source="camera",
                            gate=gate, now=0.0)
        self.assertEqual(result.status, "refused")

    def test_live_camera_allowed_with_consent_but_no_fabrication(self):
        gate = ConsentGate()
        gate.grant("camera", ttl_seconds=60, now=0.0)
        result = run_vision(self.apple, self.png, source="camera",
                            gate=gate, now=1.0)
        self.assertEqual(result.status, "ok")
        self.assertIsNone(result.metadata["content"])  # backend's job
        self.assertEqual(result.detection.format, "png")

    def test_file_vision_needs_no_consent(self):
        result = run_vision(self.apple, self.png, source="file")
        self.assertEqual(result.status, "ok")

    def test_fallback_never_fakes_vision_or_speech(self):
        self.assertEqual(run_vision(self.fallback, self.png).status,
                         "degraded")
        self.assertEqual(run_speech_in(self.fallback, self.mp3).status,
                         "degraded")
        out = run_speech_out(self.fallback, "hello", language="en-US")
        self.assertEqual(out.status, "degraded")
        self.assertNotIn("audio", out.metadata)

    def test_mic_consent_and_speech_out_language(self):
        gate = ConsentGate()
        self.assertEqual(
            run_speech_in(self.apple, self.mp3, source="mic",
                          gate=gate, now=0.0).status, "refused")
        gate.grant("mic", ttl_seconds=60, now=0.0)
        self.assertEqual(
            run_speech_in(self.apple, self.mp3, source="mic",
                          gate=gate, now=1.0).status, "ok")
        ok = run_speech_out(self.apple, "مرحبا", language="ar-EG")
        self.assertEqual(ok.status, "ok")
        self.assertIsNone(ok.metadata["audio"])
        undeclared = run_speech_out(self.apple, "bonjour", language="fr-FR")
        self.assertEqual(undeclared.status, "degraded")
        self.assertEqual(
            run_speech_out(self.apple, "  ").status, "refused")
        self.assertEqual(
            run_speech_out(self.apple, "x", language="!!").status,
            "refused")


if __name__ == "__main__":
    unittest.main(verbosity=2)
