# Skill: screen_patch_diff

**Purpose.** Decide, before any vision encode, whether the screen
changed enough to be worth Zero looking at it again.

**When Zero uses it.** Every screen observation in Mute Phone /
Mute: on accessibility-tree change events and at a low sampling rate
(2–4 Hz) while Zero is watching the screen. Never as a substitute
for looking when the user explicitly asks about the screen — an
explicit ask always encodes.

**Inputs.** Downscaled grayscale frame bytes + dimensions,
accessibility-tree text, private rectangles, battery level/charging,
and whether the tree reliably describes this surface (False for
video/canvas/maps/games/camera). Full contract in `README.md`.

**Output.** `Decision.needs_vision` with a reason
(`tree_unchanged`, `no_change`, `below_threshold`,
`below_battery_raised_bar`, `private_only_change`,
`hysteresis_hold`, `changed`, `changed_urgent`, `first_frame`,
`size_changed`) and public changed-tile detail. Private tiles are
never located in the output.

**Rules.**
- Private-only change never triggers vision; private rects are
  masked by the caller before any encode.
- Tree unchanged + reliable tree = skip, even if pixels moved.
- Low battery raises the bar; charging cancels it.
- If a triggered encode is dropped, reset the differ.

**Evidence.** 31 unit tests; bench on synthetic labelled cases
(14/14, false-skip 0, false-trigger 0) and synthetic streams
(mixed session 90.0% of vision calls skipped vs always-vision);
measured 5.483 ms/frame `observe` at 390×844 in CPython on the
build machine. Synthetic frames — not a real-device claim.
See `README.md` and `bench_results.json`.
