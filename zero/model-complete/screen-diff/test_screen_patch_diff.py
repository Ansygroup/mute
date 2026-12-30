"""Tests for screen_patch_diff on SYNTHETIC frames only. Run: python3 -m unittest -v"""

import unittest

import synth
from screen_patch_diff import (
    Config, ScreenPatchDiffer, battery_scale, compare, mask_private,
    private_tile_set, tile_fingerprints, tree_digest,
)

W, H = 390, 844
BASE = synth.base_screen(W, H)
PRIVATE_RECT = (16, H - 160, 160, 120)  # inside the image block, bottom-left


class StatelessTests(unittest.TestCase):
    def test_identical_frame_skips(self):
        d = compare(BASE, BASE, W, H)
        self.assertFalse(d.needs_vision)
        self.assertEqual(d.reason, "no_change")
        self.assertEqual(d.changed_count, 0)

    def test_small_noise_skips(self):
        noisy = synth.add_noise(BASE, amplitude=3, seed=1)
        d = compare(BASE, noisy, W, H)
        self.assertFalse(d.needs_vision, d)

    def test_typing_triggers(self):
        typed = synth.with_glyphs(BASE, W, H, count=8, y=200)
        d = compare(BASE, typed, W, H)
        self.assertTrue(d.needs_vision, d)
        self.assertEqual(d.reason, "changed")
        self.assertGreaterEqual(d.changed_count, 3)

    def test_cursor_blink_single_tile_skips(self):
        blink = synth.with_glyphs(BASE, W, H, count=1, y=200)
        d = compare(BASE, blink, W, H)
        self.assertFalse(d.needs_vision, d)
        self.assertEqual(d.reason, "below_threshold")

    def test_scroll_triggers_hard(self):
        scrolled = synth.shift_up(BASE, W, H, dy=120)
        d = compare(BASE, scrolled, W, H)
        self.assertTrue(d.needs_vision, d)
        self.assertGreater(d.changed_ratio, 0.20)

    def test_video_like_noise_triggers_when_tree_unreliable(self):
        video = synth.random_region(BASE, W, H, (0, 200, W, 300), seed=7)
        d = compare(BASE, video, W, H, prev_tree="player", curr_tree="player",
                    tree_reliable=False)
        self.assertTrue(d.needs_vision, d)

    def test_tree_unchanged_skips_despite_pixel_change(self):
        scrolled = synth.shift_up(BASE, W, H, dy=120)
        d = compare(BASE, scrolled, W, H,
                    prev_tree="Home\nMessages\nSettings",
                    curr_tree="Home\nMessages\nSettings")
        self.assertFalse(d.needs_vision)
        self.assertEqual(d.reason, "tree_unchanged")
        self.assertTrue(d.tree_unchanged)
        self.assertGreater(d.changed_count, 0)  # pixels moved; tree still wins

    def test_tree_whitespace_only_difference_is_unchanged(self):
        self.assertEqual(tree_digest("Home\n  Messages "),
                         tree_digest("Home\nMessages"))

    def test_tree_changed_falls_through_to_pixels(self):
        typed = synth.with_glyphs(BASE, W, H, count=8, y=200)
        d = compare(BASE, typed, W, H, prev_tree="hello", curr_tree="hello world")
        self.assertTrue(d.needs_vision, d)
        self.assertFalse(d.tree_unchanged)

    def test_private_only_change_skips_and_hides_detail(self):
        changed = synth.invert_region(BASE, W, H, PRIVATE_RECT)
        d = compare(BASE, changed, W, H, private_rects=[PRIVATE_RECT])
        self.assertFalse(d.needs_vision, d)
        self.assertEqual(d.reason, "private_only_change")
        self.assertTrue(d.private_change_present)
        self.assertEqual(d.changed_tiles, ())
        self.assertEqual(d.changed_count, 0)

    def test_private_tiles_never_in_detail_even_when_triggered(self):
        changed = synth.invert_region(synth.shift_up(BASE, W, H, 120),
                                      W, H, PRIVATE_RECT)
        d = compare(BASE, changed, W, H, private_rects=[PRIVATE_RECT])
        self.assertTrue(d.needs_vision, d)
        private = private_tile_set(W, H, 16, [PRIVATE_RECT])
        self.assertTrue(private)
        for tile in d.changed_tiles:
            self.assertNotIn(tile, private)

    def test_private_hook(self):
        changed = synth.invert_region(BASE, W, H, PRIVATE_RECT)
        hook = lambda c, r: (c, r) in private_tile_set(W, H, 16, [PRIVATE_RECT])
        d = compare(BASE, changed, W, H, private_hook=hook)
        self.assertFalse(d.needs_vision, d)
        self.assertEqual(d.changed_tiles, ())

    def test_low_battery_raises_bar_for_typing_not_scroll(self):
        # A short word: over the normal bar, under the low-battery bar.
        typed = synth.with_glyphs(BASE, W, H, count=4, y=200)
        normal = compare(BASE, typed, W, H, battery_level=0.9)
        low = compare(BASE, typed, W, H, battery_level=0.15)
        self.assertTrue(normal.needs_vision, normal)
        self.assertFalse(low.needs_vision, low)
        self.assertEqual(low.reason, "below_battery_raised_bar")
        self.assertGreater(low.effective_min_changed_tiles,
                           normal.effective_min_changed_tiles)
        scrolled = synth.shift_up(BASE, W, H, dy=120)
        self.assertTrue(compare(BASE, scrolled, W, H,
                                battery_level=0.15).needs_vision)

    def test_charging_cancels_battery_bar(self):
        typed = synth.with_glyphs(BASE, W, H, count=8, y=200)
        d = compare(BASE, typed, W, H, battery_level=0.05, charging=True)
        self.assertTrue(d.needs_vision, d)
        self.assertEqual(d.battery_scale, 1.0)

    def test_battery_scale_bands(self):
        self.assertEqual(battery_scale(None), 1.0)
        self.assertEqual(battery_scale(0.9), 1.0)
        self.assertEqual(battery_scale(0.3), 1.6)
        self.assertEqual(battery_scale(0.15), 2.5)
        self.assertEqual(battery_scale(0.05), 4.0)
        self.assertEqual(battery_scale(15), 2.5)  # percent form

    def test_mask_private_paints_rect_only(self):
        masked = mask_private(BASE, W, H, [PRIVATE_RECT], fill=0)
        x, y, w, h = PRIVATE_RECT
        self.assertEqual(masked[y * W + x], 0)
        self.assertEqual(masked[0], BASE[0])  # header untouched
        self.assertEqual(len(masked), len(BASE))

    def test_bad_frame_size_raises(self):
        with self.assertRaises(ValueError):
            compare(BASE, b"\x00" * 10, W, H)
        with self.assertRaises(ValueError):
            tile_fingerprints(BASE, W, H + 1)

    def test_tile_size_8_also_works(self):
        typed = synth.with_glyphs(BASE, W, H, count=8, y=200)
        d = compare(BASE, typed, W, H, config=Config(tile_size=8))
        self.assertTrue(d.needs_vision, d)
        self.assertGreater(d.total_tiles, 1325)


class StatefulTests(unittest.TestCase):
    def setUp(self):
        self.differ = ScreenPatchDiffer()
        first = self.differ.observe(BASE, W, H, tree_text="home")
        self.assertTrue(first.needs_vision)
        self.assertEqual(first.reason, "first_frame")

    def test_static_stream_never_retriggers(self):
        for i in range(20):
            d = self.differ.observe(synth.add_noise(BASE, 3, seed=i), W, H,
                                    tree_text="home")
            self.assertFalse(d.needs_vision, d)

    def test_hysteresis_holds_one_frame_then_triggers(self):
        typed = synth.with_glyphs(BASE, W, H, count=8, y=200)
        first = self.differ.observe(typed, W, H, tree_text="home typed")
        self.assertFalse(first.needs_vision, first)
        self.assertEqual(first.reason, "hysteresis_hold")
        self.assertEqual(first.pending_count, 1)
        second = self.differ.observe(typed, W, H, tree_text="home typed")
        self.assertTrue(second.needs_vision, second)
        self.assertEqual(second.reason, "changed")
        # Reference moved: same frame again is now static.
        third = self.differ.observe(typed, W, H, tree_text="home typed")
        self.assertFalse(third.needs_vision, third)

    def test_transient_flash_never_triggers(self):
        flash = synth.with_glyphs(BASE, W, H, count=8, y=200)
        held = self.differ.observe(flash, W, H, tree_text="flash")
        self.assertFalse(held.needs_vision, held)
        back = self.differ.observe(BASE, W, H, tree_text="home again")
        self.assertFalse(back.needs_vision, back)
        self.assertEqual(back.pending_count, 0)

    def test_urgent_scroll_triggers_immediately(self):
        scrolled = synth.shift_up(BASE, W, H, dy=120)
        d = self.differ.observe(scrolled, W, H, tree_text="scrolled")
        self.assertTrue(d.needs_vision, d)
        self.assertEqual(d.reason, "changed_urgent")

    def test_gradual_typing_accumulates_against_reference(self):
        # One glyph at a time: each step alone is below the bar, but the
        # reference does not move, so the total eventually crosses it.
        triggered = False
        for n in range(1, 13):
            frame = synth.with_glyphs(BASE, W, H, count=n, y=200)
            d = self.differ.observe(frame, W, H, tree_text=f"typed {n}")
            if d.needs_vision:
                triggered = True
                break
        self.assertTrue(triggered)

    def test_size_change_triggers_and_resets(self):
        small = synth.base_screen(320, 640)
        d = self.differ.observe(small, 320, 640)
        self.assertTrue(d.needs_vision)
        self.assertEqual(d.reason, "size_changed")

    def test_private_churn_does_not_accumulate(self):
        for i in range(5):
            frame = synth.invert_region(BASE, W, H, PRIVATE_RECT) \
                if i % 2 else BASE
            d = self.differ.observe(frame, W, H, tree_text=f"t{i}",
                                    private_rects=[PRIVATE_RECT])
            self.assertFalse(d.needs_vision, d)
            self.assertEqual(d.changed_tiles, ())


if __name__ == "__main__":
    unittest.main()


# --- regression tests from zero-audit-0535 probes (2026-12-29) ---
from screen_patch_diff import public_frame_digest


def _rect(frame, x, y, w, h, val):
    b = bytearray(frame)
    for yy in range(y, y + h):
        b[yy * W + x:yy * W + x + w] = bytes([val]) * w
    return bytes(b)


class AuditRegressionTests(unittest.TestCase):
    PRIV = [(32, 32, 64, 32)]

    def test_private_only_change_keeps_digest(self):
        blank = bytes([200]) * (W * H)
        changed = _rect(blank, 32, 32, 64, 32, 0)
        d1 = compare(blank, blank, W, H, private_rects=self.PRIV)
        d2 = compare(blank, changed, W, H, private_rects=self.PRIV)
        self.assertFalse(d2.needs_vision)
        self.assertEqual(d1.frame_digest, d2.frame_digest)  # no oracle
        differ = ScreenPatchDiffer()
        first = differ.observe(blank, W, H, private_rects=self.PRIV)
        dec = differ.observe(changed, W, H, private_rects=self.PRIV)
        self.assertEqual(first.frame_digest, dec.frame_digest)

    def test_mask_private_supports_hook_and_tiles(self):
        blank = bytes([200]) * (W * H)
        hook = lambda c, r: (c, r) == (2, 2)
        masked = mask_private(blank, W, H, [], fill=0,
                              private_hook=hook, tile_size=16)
        self.assertEqual(masked[32 * W + 32], 0)      # hook tile painted
        self.assertEqual(masked[0], 200)               # elsewhere intact
        masked2 = mask_private(blank, W, H, fill=0,
                               extra_tiles=[(2, 2)], tile_size=16)
        self.assertEqual(masked2[47 * W + 47], 0)
        self.assertEqual(masked2[48 * W + 48], 200)

    def test_sticky_private_rect_removal(self):
        blank = bytes([200]) * (W * H)
        differ = ScreenPatchDiffer()
        differ.observe(blank, W, H, private_rects=self.PRIV)
        priv_changed = _rect(blank, 32, 32, 64, 32, 0)
        differ.observe(priv_changed, W, H, private_rects=self.PRIV)
        # rect removed, same content: tiles stay masked/excluded
        dec = differ.observe(priv_changed, W, H, private_rects=[])
        self.assertFalse(dec.needs_vision)
        self.assertGreater(dec.sticky_private_count, 0)
        self.assertTrue(dec.mask_tiles)
        # later public change triggers, but former private tiles are
        # still in mask_tiles so the caller masks them in the encode
        pub = _rect(priv_changed, 200, 400, 160, 160, 0)
        differ.observe(pub, W, H, private_rects=[])
        dec = differ.observe(pub, W, H, private_rects=[])
        self.assertTrue(dec.needs_vision)
        self.assertTrue(dec.mask_tiles)
        masked = mask_private(pub, W, H, [], fill=0,
                              extra_tiles=dec.mask_tiles, tile_size=16)
        self.assertEqual(masked[32 * W + 32], 0)
        # explicit clear invalidates reference and re-triggers
        differ.clear_sticky_private()
        dec = differ.observe(pub, W, H, private_rects=[])
        self.assertTrue(dec.needs_vision)
        self.assertEqual(dec.reason, "sticky_cleared")
        self.assertEqual(dec.mask_tiles, ())

    def test_tree_digest_invalidated_across_no_tree_gap(self):
        blank = bytes([200]) * (W * H)
        differ = ScreenPatchDiffer()
        differ.observe(blank, W, H, tree_text="home screen")
        big = _rect(blank, 0, 0, W, 400, 0)
        self.assertTrue(differ.observe(big, W, H).needs_vision)
        dec = differ.observe(blank, W, H, tree_text="home screen")
        self.assertNotEqual(dec.reason, "tree_unchanged")
        self.assertTrue(dec.needs_vision)

    def test_all_private_never_requests_vision(self):
        blank = bytes([200]) * (W * H)
        differ = ScreenPatchDiffer()
        dec = differ.observe(blank, W, H, private_rects=[(0, 0, W, H)])
        self.assertFalse(dec.needs_vision)
        self.assertEqual(dec.reason, "all_private")
        self.assertEqual(dec.public_tiles, 0)
        dec = compare(blank, _rect(blank, 0, 0, W, H, 0), W, H,
                      private_rects=[(0, 0, W, H)])
        self.assertFalse(dec.needs_vision)
        self.assertEqual(dec.reason, "all_private")

    def test_config_validation_and_battery_nan(self):
        for kwargs in ({"tile_size": 0}, {"mean_delta": -5},
                       {"confirm_frames": 0}, {"change_ratio": -1},
                       {"change_ratio": float("nan")},
                       {"sample_step": 0}):
            with self.assertRaises(ValueError, msg=str(kwargs)):
                Config(**kwargs)
        self.assertEqual(battery_scale(float("nan")), 4.0)
