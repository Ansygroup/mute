"""Tests for the synthetic dictation pipeline (stand-in, not ASR)."""
import unittest

from dictation import (FRAME_MS, DictationPipeline, Frame, ack_phrase,
                       decode_tokens, normalize_lang, REDIRECT_TOKEN)


def feed_utterance(pipe, start_seq=0, start_t=0, lang="en-US",
                   tokens=(0, 2, 3), frames_per_token=3, energy=0.8,
                   pre_silence=3, post_silence=20):
    seq, t = start_seq, start_t
    events = []
    for _ in range(pre_silence):
        events += pipe.feed(Frame(seq, t, 0.02, None, lang)); seq += 1; t += FRAME_MS
    onset_t = t
    for tok in tokens:
        for j in range(frames_per_token):
            events += pipe.feed(Frame(seq, t, energy,
                                      tok if j == 0 else None, lang))
            seq += 1; t += FRAME_MS
    for _ in range(post_silence):
        events += pipe.feed(Frame(seq, t, 0.02, None, lang)); seq += 1; t += FRAME_MS
    return events, onset_t, seq, t


class LangTagTests(unittest.TestCase):
    def test_normalization(self):
        self.assertEqual(normalize_lang("ar_eg").canonical, "ar-EG")
        self.assertEqual(normalize_lang("EN-us").canonical, "en-US")
        self.assertEqual(normalize_lang("zh-CN").canonical, "zh-Hans-CN")
        self.assertEqual(normalize_lang("zh-Hant-TW").canonical, "zh-Hant-TW")
        self.assertEqual(normalize_lang("iw").canonical, "he")
        self.assertEqual(normalize_lang("pt-BR").fallback_chain,
                         ("pt-BR", "pt", "und"))
        self.assertEqual(normalize_lang("zh-Hans-CN").fallback_chain,
                         ("zh-Hans-CN", "zh-Hans", "zh", "und"))

    def test_rtl_and_unknown(self):
        self.assertTrue(normalize_lang("ar-SA").rtl)
        self.assertTrue(normalize_lang("ur-PK").rtl)
        self.assertFalse(normalize_lang("en-US").rtl)
        self.assertEqual(normalize_lang("").canonical, "und")
        self.assertEqual(normalize_lang("!!").canonical, "und")
        self.assertEqual(normalize_lang(None).canonical, "und")

    def test_ack_and_decode_fallbacks(self):
        self.assertEqual(ack_phrase(normalize_lang("ar-EG")), "أسمعك")
        self.assertEqual(ack_phrase(normalize_lang("sw-KE")), "Listening")
        self.assertEqual(decode_tokens([(0, "sw-KE")]), "[t0]")
        self.assertEqual(decode_tokens([(0, "zh-Hans-CN"), (2, "zh-Hans-CN")]),
                         "打开项目")  # no spaces for zh


class PipelineTests(unittest.TestCase):
    def test_ack_before_partial_before_final(self):
        pipe = DictationPipeline()
        events, onset_t, _, _ = feed_utterance(pipe)
        kinds = [e.kind for e in events]
        self.assertLess(kinds.index("ack"), kinds.index("partial"))
        self.assertLess(kinds.index("partial"), kinds.index("final"))
        ack = next(e for e in events if e.kind == "ack")
        partial = next(e for e in events if e.kind == "partial")
        final = next(e for e in events if e.kind == "final")
        self.assertEqual(ack.t_ms - onset_t, FRAME_MS)        # 2nd frame
        self.assertEqual(partial.t_ms - onset_t, 3 * FRAME_MS)  # 4th frame
        self.assertEqual(final.detail["endpoint_delay_ms"], 15 * FRAME_MS)
        self.assertEqual(final.text, "open project now")
        self.assertTrue(final.detail["stand_in_not_asr"])

    def test_arabic_final_and_ack(self):
        pipe = DictationPipeline()
        events, _, _, _ = feed_utterance(pipe, lang="ar-EG", tokens=(0, 2, 3))
        ack = next(e for e in events if e.kind == "ack")
        final = next(e for e in events if e.kind == "final")
        self.assertEqual(ack.text, "أسمعك")
        self.assertEqual(ack.lang, "ar-EG")
        self.assertEqual(final.text, "افتح مشروع الآن")

    def test_short_noise_discarded_no_final(self):
        pipe = DictationPipeline()
        events = []
        for i in range(2):  # cough-like burst, no token
            events += pipe.feed(Frame(i, i * FRAME_MS, 0.9, None, "en-US"))
        for i in range(2, 25):
            events += pipe.feed(Frame(i, i * FRAME_MS, 0.01, None, "en-US"))
        self.assertNotIn("final", [e.kind for e in events])
        self.assertIn("discarded", [e.kind for e in events])
        self.assertEqual(pipe.accounting()["lost_speech_frames"], 0)

    def test_single_frame_blip_no_ack(self):
        pipe = DictationPipeline()
        events = pipe.feed(Frame(0, 0, 0.95, None, "en-US"))
        events += pipe.feed(Frame(1, FRAME_MS, 0.01, None, "en-US"))
        self.assertEqual(events, [])
        self.assertEqual(pipe.accounting()["rejected_frames"], 1)

    def test_barge_in_interrupt(self):
        pipe = DictationPipeline()
        pipe.set_assistant_speaking(True, "tts-1")
        events, onset_t, _, _ = feed_utterance(pipe, tokens=(4, 0, 2))
        interrupts = [e for e in events if e.kind == "interrupt"]
        self.assertEqual(len(interrupts), 1)
        self.assertEqual(interrupts[0].detail["cancelled_assistant_id"], "tts-1")
        self.assertEqual(interrupts[0].t_ms - onset_t, 3 * FRAME_MS)
        self.assertFalse(pipe.assistant_speaking)

    def test_cough_does_not_interrupt(self):
        pipe = DictationPipeline()
        pipe.set_assistant_speaking(True, "tts-2")
        events = []
        for i in range(3):  # below interrupt_frames=4
            events += pipe.feed(Frame(i, i * FRAME_MS, 0.9, None, "en-US"))
        for i in range(3, 30):
            events += pipe.feed(Frame(i, i * FRAME_MS, 0.01, None, "en-US"))
        self.assertNotIn("interrupt", [e.kind for e in events])
        self.assertTrue(pipe.assistant_speaking)

    def test_redirect_token(self):
        pipe = DictationPipeline()
        pipe.set_assistant_speaking(True, "tts-3")
        events, _, _, _ = feed_utterance(
            pipe, lang="ar-SA", tokens=(REDIRECT_TOKEN, 5, 6))
        self.assertIn("redirect", [e.kind for e in events])
        final = next(e for e in events if e.kind == "final")
        self.assertNotIn("99", final.text)

    def test_explicit_redirect_accounts_frames(self):
        pipe = DictationPipeline()
        seq = t = 0
        for j in range(9):
            pipe.feed(Frame(seq, t, 0.8, 0 if j == 0 else None, "en-US"))
            seq += 1; t += FRAME_MS
        out = pipe.redirect("fr-FR", t)
        self.assertEqual(out[0].kind, "redirect")
        self.assertEqual(out[0].lang, "fr-FR")
        self.assertEqual(pipe.accounting()["lost_speech_frames"], 0)

    def test_language_switch_mid_utterance(self):
        pipe = DictationPipeline()
        seq = t = 0
        events = []
        for tok, lang in [(0, "en-US"), (2, "en-US"), (3, "ar-EG")]:
            for j in range(3):
                events += pipe.feed(Frame(seq, t, 0.8,
                                          tok if j == 0 else None, lang))
                seq += 1; t += FRAME_MS
        for _ in range(20):
            events += pipe.feed(Frame(seq, t, 0.01, None, "ar-EG"))
            seq += 1; t += FRAME_MS
        self.assertIn("language_switch", [e.kind for e in events])
        final = next(e for e in events if e.kind == "final")
        self.assertEqual(final.detail["langs"], ["en-US", "ar-EG"])
        self.assertIn("الآن", final.text)

    def test_long_utterance_chunks_and_no_loss(self):
        pipe = DictationPipeline()
        events, _, _, _ = feed_utterance(
            pipe, tokens=tuple(range(12)) * 3, frames_per_token=3)
        chunks = [e for e in events if e.kind == "chunk"]
        self.assertGreaterEqual(len(chunks), 2)  # 108 speech frames / 50
        acct = pipe.accounting()
        self.assertEqual(acct["lost_speech_frames"], 0)
        self.assertEqual(acct["chunk_loss_rate"], 0.0)
        self.assertEqual(acct["tokens_fed"], acct["tokens_in_finals"])

    def test_two_utterances_reset(self):
        pipe = DictationPipeline()
        e1, _, seq, t = feed_utterance(pipe)
        e2, _, _, _ = feed_utterance(pipe, start_seq=seq, start_t=t,
                                     lang="es-ES", tokens=(0, 2))
        finals = [e for e in e1 + e2 if e.kind == "final"]
        self.assertEqual(len(finals), 2)
        self.assertNotEqual(finals[0].utterance_id, finals[1].utterance_id)
        self.assertEqual(pipe.accounting()["lost_speech_frames"], 0)


if __name__ == "__main__":
    unittest.main()
