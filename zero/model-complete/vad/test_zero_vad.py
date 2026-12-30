"""Unit tests for zero_vad on planted synthetic audio. Run:
    python3 -m unittest -v
"""

import unittest

from synth import build
from zero_vad import VadConfig, VoiceActivityDetector, frame_features


def run(parts, config=None, seed=7):
    frames, truth = build(parts, seed=seed)
    vad = VoiceActivityDetector(config or VadConfig())
    segments = []
    for frame in frames:
        segments.extend(vad.push_frame(frame))
    segments.extend(vad.flush())
    return segments, truth, vad


class TestSegmentation(unittest.TestCase):
    def test_clean_two_utterances(self):
        segs, truth, _ = run([("silence", 50, -62), ("speech", 100, -18),
                              ("silence", 60, -62), ("speech", 80, -18),
                              ("silence", 60, -62)])
        self.assertEqual(len(segs), 2)
        for seg, (start, end) in zip(segs, truth):
            self.assertLessEqual(abs(seg.core_start_frame - start), 2)
            self.assertLessEqual(abs(seg.core_end_frame - end), 2)
            self.assertEqual(seg.reason, "silence")

    def test_pre_roll_reaches_back_but_not_into_previous(self):
        segs, truth, _ = run([("silence", 50, -62), ("speech", 100, -18),
                              ("silence", 40, -62), ("speech", 50, -18),
                              ("silence", 50, -62)])
        self.assertEqual(segs[0].pre_roll_frames, 20)  # 200 ms
        self.assertGreaterEqual(segs[1].start_frame, segs[0].core_end_frame)

    def test_short_burst_rejected_by_min_speech(self):
        segs, _, vad = run([("silence", 50, -62), ("speech", 3, -12),
                            ("silence", 60, -62)])
        self.assertEqual(segs, [])
        self.assertGreaterEqual(vad.candidates_rejected, 1)

    def test_loud_white_noise_burst_rejected_by_zcr_gate(self):
        segs, _, _ = run([("silence", 50, -62), ("noise", 30, -12),
                          ("silence", 60, -62)])
        self.assertEqual(segs, [])

    def test_internal_pause_bridged_long_pause_splits(self):
        bridged, _, _ = run([("silence", 50, -62), ("speech", 50, -18),
                             ("silence", 20, -62), ("speech", 50, -18),
                             ("silence", 60, -62)])
        self.assertEqual(len(bridged), 1)  # 200 ms pause < 300 ms hangover
        split, _, _ = run([("silence", 50, -62), ("speech", 50, -18),
                           ("silence", 50, -62), ("speech", 50, -18),
                           ("silence", 60, -62)])
        self.assertEqual(len(split), 2)  # 500 ms pause splits

    def test_pause_exactly_at_min_silence_splits(self):
        segs, _, _ = run([("silence", 50, -62), ("speech", 50, -18),
                          ("silence", 30, -62), ("speech", 50, -18),
                          ("silence", 60, -62)])
        self.assertEqual(len(segs), 2)

    def test_noisy_ambient(self):
        segs, truth, _ = run([("noise", 80, -42), ("speech", 100, -18),
                              ("noise", 80, -42)])
        self.assertEqual(len(segs), 1)
        self.assertLessEqual(abs(segs[0].core_start_frame - truth[0][0]), 3)

    def test_quiet_speech_over_silence(self):
        segs, _, _ = run([("silence", 50, -62), ("speech", 80, -38),
                          ("silence", 60, -62)])
        self.assertEqual(len(segs), 1)

    def test_flush_closes_open_segment_and_drops_candidate(self):
        segs, _, _ = run([("silence", 50, -62), ("speech", 60, -18)])
        self.assertEqual(len(segs), 1)
        self.assertEqual(segs[0].reason, "flush")
        segs, _, vad = run([("silence", 50, -62), ("speech", 5, -18)])
        self.assertEqual(segs, [])  # 50 ms < min speech, dropped at flush
        self.assertGreaterEqual(vad.candidates_rejected, 1)

    def test_empty_and_all_silence(self):
        vad = VoiceActivityDetector()
        self.assertEqual(vad.flush(), [])
        segs, _, _ = run([("silence", 200, -62)])
        self.assertEqual(segs, [])

    def test_loud_speech_at_stream_start_bypasses_calibration(self):
        segs, truth, _ = run([("speech", 80, -16), ("silence", 60, -62)])
        self.assertEqual(len(segs), 1)
        self.assertLessEqual(abs(segs[0].core_start_frame - truth[0][0]), 2)

    def test_quiet_speech_at_stream_start_bypasses_calibration(self):
        segs, _, _ = run([("speech", 80, -38), ("silence", 60, -62)])
        self.assertEqual(len(segs), 1)
        self.assertEqual(segs[0].core_start_frame, 0)

    def test_fricative_tail_continues_but_never_starts(self):
        segs, truth, _ = run([("silence", 50, -62), ("speech", 60, -18),
                              ("fricative", 15, -20), ("silence", 60, -62)])
        self.assertEqual(len(segs), 1)
        self.assertLessEqual(abs(segs[0].core_end_frame - truth[0][1]), 2)
        segs, _, _ = run([("silence", 50, -62), ("fricative", 80, -18),
                          ("silence", 60, -62)])
        self.assertEqual(segs, [])  # known limit, measured in benchmark


class TestMaxSplitResume(unittest.TestCase):
    """The resume-on-split-frame edge case, implemented originally here:
    when a segment hits the duration cap and the next frame is speech,
    the continuation must open on that exact frame, already confirmed,
    contiguous with the previous segment, frame counted exactly once."""

    def test_long_speech_splits_contiguously(self):
        # 50 silence + 700 speech (7 s) + 60 silence; cap is 300 frames.
        segs, truth, _ = run([("silence", 50, -62), ("speech", 700, -18),
                              ("silence", 60, -62)])
        self.assertEqual(len(segs), 3)
        self.assertEqual([s.reason for s in segs],
                         ["max_split", "max_split", "silence"])
        self.assertEqual([s.continued for s in segs], [False, True, True])
        for prev, nxt in zip(segs, segs[1:]):
            # Contiguous: no gap (dropped frame), no overlap (double count).
            self.assertEqual(nxt.core_start_frame, prev.core_end_frame)
            self.assertEqual(nxt.pre_roll_frames, 0)
        covered = sum(s.core_end_frame - s.core_start_frame for s in segs)
        self.assertEqual(covered, truth[0][1] - truth[0][0])
        self.assertEqual(segs[0].core_start_frame, truth[0][0])
        self.assertEqual(segs[-1].core_end_frame, truth[0][1])

    def test_split_frame_needs_no_reconfirmation(self):
        # Only 5 speech frames after the cap, then silence. If resume
        # went back through min-speech (10 frames) confirmation, this
        # tail would be dropped; it must survive as its own segment.
        segs, truth, _ = run([("silence", 50, -62), ("speech", 305, -18),
                              ("silence", 60, -62)])
        self.assertEqual(len(segs), 2)
        self.assertTrue(segs[1].continued)
        self.assertEqual(segs[1].core_end_frame - segs[1].core_start_frame, 5)
        self.assertEqual(segs[1].core_end_frame, truth[0][1])

    def test_speech_ending_exactly_at_cap_makes_no_empty_segment(self):
        segs, _, _ = run([("silence", 50, -62), ("speech", 300, -18),
                          ("silence", 60, -62)])
        self.assertEqual(len(segs), 1)
        self.assertEqual(segs[0].core_end_frame - segs[0].core_start_frame, 300)

    def test_pause_straddling_cap_then_resume(self):
        # Speech, 200 ms pause crossing the cap, speech again: the cap
        # closes segment 1, resume opens segment 2 at the speech frame.
        segs, _, _ = run([("silence", 50, -62), ("speech", 290, -18),
                          ("silence", 20, -62), ("speech", 60, -18),
                          ("silence", 60, -62)])
        self.assertEqual(len(segs), 2)
        self.assertEqual(segs[0].reason, "max_split")
        self.assertTrue(segs[1].continued)
        self.assertLessEqual(segs[0].core_end_frame, segs[1].core_start_frame)


class TestFeatures(unittest.TestCase):
    def test_speech_and_noise_features_separate(self):
        frames, _ = build([("speech", 5, -18), ("noise", 5, -18)])
        speech_zcr = [frame_features(f)[1] for f in frames[:5]]
        noise_zcr = [frame_features(f)[1] for f in frames[5:]]
        self.assertLess(max(speech_zcr), 0.40)
        self.assertGreater(min(noise_zcr), 0.40)


if __name__ == "__main__":
    unittest.main()
