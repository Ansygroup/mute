# screen_patch_diff — Zero's "is vision needed?" gate

Original, pure-Python-stdlib module (no copied code, no dependencies).
It decides cheaply whether a new screen frame needs a vision
re-encode, so Mute Phone / Zero does not pay vision cost on every
frame. It never sends anything anywhere; it only answers yes/no.

## Where it sits

```
capture (native, downscaled grayscale) ─┐
accessibility tree text ────────────────┤
private rects (secure fields etc.) ─────┤
battery level / charging ───────────────┘
                │
                ▼
   ScreenPatchDiffer.observe(...)
                │
     ┌──────────┴───────────┐
  needs_vision=False     needs_vision=True
  Zero works from the    caller masks private rects
  tree / last frame      (mask_private), then encodes
                         the full frame for Zero vision
```

Order inside, cheapest first:

1. **Tree-first** — tree text unchanged since the last accepted frame
   → skip vision (`reason="tree_unchanged"`), even if pixels moved
   (clock, animation). Caller sets `tree_reliable=False` for surfaces
   the tree cannot describe (video, canvas, maps, games, camera);
   then this shortcut is disabled.
2. **Tile diff** — each 16×16 tile (configurable, 8 works too) of the
   downscaled grayscale frame is fingerprinted by mean brightness of
   the tile and its top/bottom halves. A tile counts as changed when
   its mean moves ≥10/255 (halves ≥14). Vision is a candidate when
   ≥0.2% of public tiles **and** ≥3 tiles changed — roughly a typed
   word on a 390×844 frame; a one-tile cursor blink stays under.
3. **Private masking hook** — tiles overlapping `private_rects`, or
   flagged by `private_hook(col, row)`, are never listed in
   `changed_tiles`, and a change only inside private tiles never
   triggers vision (`reason="private_only_change"`, reported only as
   the boolean `private_change_present`). Private churn is folded
   into the reference so it cannot accumulate into a later trigger.
   Private tiles are **sticky**: once private, a tile stays masked
   and excluded (reported in `Decision.mask_tiles`) until the caller
   calls `clear_sticky_private()`, so a rect flickering away cannot
   promote its content to the public baseline or the next encode.
   `mask_private` paints rects, hook tiles and `extra_tiles`
   (pass `decision.mask_tiles`). `Decision.frame_digest` is computed
   over **public tiles only** — a private-only change cannot change
   it, so it is safe to log. An all-private frame never requests
   vision (`reason="all_private"`).
4. **Hysteresis** — a non-urgent candidate must persist for
   `confirm_frames` (default 2) consecutive observations; a one-frame
   flash never triggers. A large change (≥20% of tiles: scroll,
   screen switch) triggers immediately (`changed_urgent`).
5. **Battery-aware bar** — not charging: ≥50% ×1.0, 20–50% ×1.6,
   10–20% ×2.5, <10% ×4.0 on both thresholds
   (`reason="below_battery_raised_bar"` when that is what blocked it).

The comparison reference is the last frame vision actually encoded
(or the last tree-accepted frame), not the previous frame — slow
gradual change accumulates against it until it crosses the bar.

## Integration contract (Mute Phone)

Inputs per observation (caller supplies, native side):

| Input | Type | Notes |
|---|---|---|
| `frame` | raw grayscale `bytes`, row-major | downscale natively first, ~390px wide is the tuned size; `len == width*height` |
| `width`, `height` | int | of the downscaled frame |
| `tree_text` | str or None | accessibility-tree text snapshot; only its digest is kept |
| `tree_reliable` | bool | False for video/canvas/map/game/camera surfaces |
| `private_rects` | list of `(x,y,w,h)` in frame pixels | secure fields / caller-classified regions; this module cannot detect private content by itself |
| `battery_level` | 0.0–1.0 (or percent) or None | plus `charging` bool |

Output `Decision`: `needs_vision`, `reason`, `changed_ratio`,
`changed_count`, `changed_tiles` (public tiles only, capped at 256,
`detail_truncated` flags the cap), `private_change_present`
(boolean only), thresholds actually applied, `frame_digest`
(fingerprint digest, not pixels).

Caller duties when `needs_vision` is True: mask everything in
`decision.mask_tiles` (current + sticky private) on the frame handed
to vision (`mask_private(..., extra_tiles=decision.mask_tiles)` is
the reference implementation), encode at full resolution, and treat
the decision as consumed — the differ has already moved its reference. If the
caller drops a triggered encode, call `reset()` so the next frame
re-triggers instead of being compared against a frame vision never
saw.

Sampling guidance: observe on tree-change events and/or at 2–4 Hz,
not at display rate. Hysteresis then adds at most one sample of
latency for non-urgent change; set `confirm_frames=1` for a
cursor-following interactive mode where latency beats cost.

Zero remains the only visible model: this gate sits in front of
Zero's vision path and exposes no other model.

## Measured results (synthetic frames, this machine)

Frames and labels are **synthetic** (drawn rectangles, seeded noise —
see `synth.py`); timings are **measured** in CPython 3.12 on this
machine (`python3 bench.py`, full data in `bench_results.json`).
No vision model was run; the baseline is "vision on every frame".
These are not phone numbers and not a real-app skip-rate claim.

Labelled cases: **14/14 as expected, false-skip 0, false-trigger 0**
(identical, small noise, typing word, cursor blink, scroll,
video-like noise with unreliable tree, tree-unchanged despite
scroll, private-only, private+scroll, low-battery short word,
low-battery scroll, charging override, hysteresis transient,
hysteresis sustained).

Synthetic streams vs always-vision:

| Stream | Frames | Vision calls | Skipped |
|---|---:|---:|---:|
| static | 60 | 1 | 98.3% |
| typing | 30 | 9 | 70.0% |
| scroll | 20 | 17 | 15.0% |
| video-like | 20 | 12 | 40.0% |
| private churn | 30 | 1 | 96.7% |
| mixed session | 120 | 12 | 90.0% |

Scroll/video correctly trigger often — content really is changing;
the saving is on static/reading/typing/private time, which is most
of a session in this synthetic mix.

Timing, median ms/frame:

| Frame | Fingerprint | `observe` (static) |
|---|---:|---:|
| 390×844 | 4.927 | 5.483 |
| 1080×2400 | 38.529 | 42.908 |

Reading: at the tuned 390px width and 2–4 observations/sec this is
roughly 1–2% of one CPython core; full-resolution input is ~8× the
cost, which is why the contract says downscale natively first. A
native (Kotlin/Swift/Rust) port of the fingerprint loop should be
far cheaper, but that is an expectation, **not measured** here.

## Known limits (critique)

- **Fixed 2026-12-29 (audit must-fixes, regression-tested):**
  public-only `frame_digest`, hook/sticky masking path, sticky
  private tiles across rect removal, tree-digest invalidation across
  no-tree gaps, all-private frames never request vision, `Config`
  validation, NaN battery reads as lowest band. Mixed-session bench
  moved 13→12 vision calls because formerly-private tiles now stay
  excluded.

- Mean-brightness fingerprints can miss a rearrangement with the
  same tile means, a colour-only change (input is grayscale), or a
  change smaller than 3 tiles (e.g. a small badge). The tree covers
  text; lower `min_changed_tiles` if badge-class changes matter.
- Tree-first is only as honest as `tree_reliable`: a canvas app
  mislabelled reliable will be skipped while it changes.
- Battery bands are chosen, not energy-measured; tune on device.
- Private safety depends on the caller supplying correct rects/hook
  and masking `mask_tiles`; unmarked private content is treated as
  public. This module cannot detect private content by itself.
- Sticky tiles accumulate until `clear_sticky_private()` (which
  invalidates the reference): a caller that never clears will slowly
  blind the gate; clear on navigation/surface change.
- `sample_step=2` reads even rows only and fingerprints are tile
  means: this is a layout-change gate, not a content-change gate
  (odd-row-only, same-mean and colour-only changes can be missed).
  Hysteresis counts consecutive candidate frames, not same-location
  change. Nothing measured on a real device/screen.

## Files

- `screen_patch_diff.py` — the module (`compare` stateless,
  `ScreenPatchDiffer` stateful, `mask_private`, `Config`, `Decision`)
- `synth.py` — deterministic synthetic frame generator (tests/bench)
- `test_screen_patch_diff.py` — 31 tests: `python3 -m unittest -v`
  (6 are audit regression tests)
- `bench.py` / `bench_results.json` — labelled cases, streams, timing
- `SKILL.md` — how Zero invokes this skill
