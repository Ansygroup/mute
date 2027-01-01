"""screen_patch_diff - cheap "is a vision re-encode needed?" gate for Zero.

Original, pure-stdlib module. No copied code.

Idea, in order (cheapest first):

1. Tree-first: if the accessibility-tree text is unchanged since the last
   accepted frame, skip vision entirely (unless the caller says the tree
   is unreliable for this surface, e.g. video / canvas / a game).
2. Tile diff: fingerprint each tile of a downscaled grayscale frame
   (mean brightness of the tile, its top half and its bottom half) and
   compare fingerprints against the last *encoded* reference frame.
   Only if enough public tiles changed by enough is vision needed.
3. Private regions: tiles inside a private rectangle (or flagged by a
   caller hook) are never listed in the result, and a change that is
   only inside private tiles never triggers vision on its own. The
   caller must still mask private rectangles before any vision encode
   (see ``mask_private``); this module never sends anything anywhere.
4. Hysteresis: a non-urgent change must persist for ``confirm_frames``
   consecutive observations before it triggers, so a one-frame flash
   (cursor blink, transient overlay) does not cost a vision call. A
   large change (scroll, screen switch) triggers immediately.
5. Battery-aware bar: on low battery (and not charging) the change
   threshold is raised, so only bigger changes earn a vision call.

The reference frame is the last frame vision actually encoded (or the
last frame accepted via the tree shortcut), not simply the previous
frame. Slow, gradual change therefore accumulates against the
reference until it crosses the bar, instead of being lost one small
step at a time.

Input contract: frames are raw grayscale bytes, one byte per pixel,
row-major, ``len(frame) == width * height``. Callers should downscale
before calling (e.g. width ~390); vision, when triggered, gets the
full-resolution masked frame from the caller, not from here.
"""

from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass, field
from typing import Callable, Iterable, Optional, Sequence, Tuple

Rect = Tuple[int, int, int, int]          # (x, y, width, height), pixels
Tile = Tuple[int, int]                    # (column, row)


@dataclass(frozen=True)
class Config:
    tile_size: int = 16                   # pixels per tile edge (8 or 16 typical)
    mean_delta: int = 10                  # tile mean change (0-255) that counts
    half_delta: int = 14                  # top/bottom-half mean change that counts
    # ~3 tiles on a 390x844 frame at tile_size=16: a typed word crosses
    # this, a one-tile cursor blink does not (min_changed_tiles guards it).
    change_ratio: float = 0.002           # fraction of public tiles that must change
    min_changed_tiles: int = 3            # ...and at least this many tiles
    urgent_ratio: float = 0.20            # at/above this, trigger immediately
    confirm_frames: int = 2               # hysteresis: frames a change must persist
    max_reported_tiles: int = 256         # cap on detail list (count stays exact)
    # Read every 2nd row by default: halves fingerprint cost (measured in
    # bench.py) while a text glyph still spans several sampled rows.
    # Set 1 for maximum sensitivity on small surfaces.
    sample_step: int = 2

    def __post_init__(self):
        def _int(name, lo, hi=None):
            v = getattr(self, name)
            if type(v) is not int or v < lo or (hi is not None and v > hi):
                raise ValueError(f"Config.{name}={v!r} out of range")
        _int("tile_size", 1)
        _int("mean_delta", 0, 255)
        _int("half_delta", 0, 255)
        _int("min_changed_tiles", 1)
        _int("confirm_frames", 1)
        _int("max_reported_tiles", 0)
        _int("sample_step", 1)
        for name in ("change_ratio", "urgent_ratio"):
            v = getattr(self, name)
            if isinstance(v, bool) or not isinstance(v, (int, float)) \
                    or not math.isfinite(v) or not 0.0 <= v <= 1.0:
                raise ValueError(f"Config.{name}={v!r} out of range")


@dataclass(frozen=True)
class Decision:
    needs_vision: bool
    reason: str
    changed_ratio: float = 0.0            # changed public tiles / public tiles
    changed_count: int = 0                # exact count of changed public tiles
    changed_tiles: Tuple[Tile, ...] = ()  # public tiles only, capped, see flag
    detail_truncated: bool = False
    total_tiles: int = 0
    public_tiles: int = 0
    private_change_present: bool = False  # boolean only: no private detail, ever
    tree_unchanged: Optional[bool] = None  # None = no tree text supplied
    effective_change_ratio: float = 0.0   # threshold actually applied (battery)
    effective_min_changed_tiles: int = 0
    battery_scale: float = 1.0
    pending_count: int = 0                # hysteresis streak so far
    frame_digest: str = ""                # PUBLIC tiles only (see below)
    mask_tiles: Tuple[Tile, ...] = ()     # tiles caller MUST mask before
                                          # any encode: current private
                                          # + sticky formerly-private
    sticky_private_count: int = 0         # mask_tiles not currently rect'd


# --------------------------------------------------------------------------
# Fingerprints
# --------------------------------------------------------------------------

def grid_size(width: int, height: int, tile_size: int) -> Tuple[int, int]:
    return (math.ceil(width / tile_size), math.ceil(height / tile_size))


def tile_fingerprints(frame: bytes, width: int, height: int,
                      tile_size: int = 16, sample_step: int = 1) -> bytes:
    """Return 3 bytes per tile: mean, top-half mean, bottom-half mean.

    Row-segment ``sum`` runs in C, which is what keeps this cheap in
    pure Python. ``sample_step=2`` reads every second row.
    """
    _check_frame(frame, width, height)
    if tile_size < 1:
        raise ValueError("tile_size must be >= 1")
    if sample_step < 1:
        raise ValueError("sample_step must be >= 1")
    cols, rows = grid_size(width, height, tile_size)
    out = bytearray(cols * rows * 3)
    for trow in range(rows):
        y0 = trow * tile_size
        y1 = min(y0 + tile_size, height)
        mid = y0 + (y1 - y0) // 2
        for tcol in range(cols):
            x0 = tcol * tile_size
            x1 = min(x0 + tile_size, width)
            top_sum = bottom_sum = top_n = bottom_n = 0
            for y in range(y0, y1, sample_step):
                seg = frame[y * width + x0: y * width + x1]
                if y < mid:
                    top_sum += sum(seg)
                    top_n += len(seg)
                else:
                    bottom_sum += sum(seg)
                    bottom_n += len(seg)
            total_n = top_n + bottom_n
            base = (trow * cols + tcol) * 3
            out[base] = (top_sum + bottom_sum) // total_n if total_n else 0
            out[base + 1] = top_sum // top_n if top_n else out[base]
            out[base + 2] = bottom_sum // bottom_n if bottom_n else out[base]
    return bytes(out)


def frame_digest(fingerprints: bytes) -> str:
    """Raw digest over ALL tiles, private included. Do NOT log this
    for a frame with private content: it is a private-content change
    oracle. Decisions carry public_frame_digest instead."""
    return hashlib.blake2b(fingerprints, digest_size=16).hexdigest()


def public_frame_digest(fingerprints: bytes, private: frozenset,
                        cols: int) -> str:
    """Digest with private tiles zeroed first: a private-only change
    cannot change this value, so it is safe to log."""
    if not private:
        return frame_digest(fingerprints)
    buf = bytearray(fingerprints)
    for (c, r) in private:
        base = (r * cols + c) * 3
        buf[base:base + 3] = b"\x00\x00\x00"
    return frame_digest(bytes(buf))


def tree_digest(tree_text: Optional[str]) -> Optional[str]:
    """Digest of whitespace-normalised tree text; the text itself is not kept."""
    if tree_text is None:
        return None
    normalised = "\n".join(
        " ".join(line.split()) for line in tree_text.splitlines() if line.split()
    )
    return hashlib.blake2b(normalised.encode("utf-8"), digest_size=16).hexdigest()


def _check_frame(frame: bytes, width: int, height: int) -> None:
    if width < 1 or height < 1:
        raise ValueError("width and height must be >= 1")
    if len(frame) != width * height:
        raise ValueError(
            f"frame has {len(frame)} bytes, expected width*height={width * height}"
        )


# --------------------------------------------------------------------------
# Private regions
# --------------------------------------------------------------------------

def private_tile_set(width: int, height: int, tile_size: int,
                     private_rects: Optional[Iterable[Rect]] = None,
                     private_hook: Optional[Callable[[int, int], bool]] = None,
                     ) -> frozenset:
    """Tiles covered by private rects and/or flagged by ``private_hook(col,row)``.

    A tile that even partly overlaps a private rect counts as private:
    erring towards hiding is the safe direction.
    """
    cols, rows = grid_size(width, height, tile_size)
    private = set()
    for rect in private_rects or ():
        x, y, w, h = rect
        if w <= 0 or h <= 0:
            continue
        c0 = max(0, x // tile_size)
        r0 = max(0, y // tile_size)
        c1 = min(cols - 1, (x + w - 1) // tile_size)
        r1 = min(rows - 1, (y + h - 1) // tile_size)
        for r in range(r0, r1 + 1):
            for c in range(c0, c1 + 1):
                private.add((c, r))
    if private_hook is not None:
        for r in range(rows):
            for c in range(cols):
                if (c, r) not in private and private_hook(c, r):
                    private.add((c, r))
    return frozenset(private)


def mask_private(frame: bytes, width: int, height: int,
                 private_rects: Optional[Iterable[Rect]] = None,
                 fill: int = 0,
                 private_hook: Optional[Callable[[int, int], bool]] = None,
                 tile_size: int = 16,
                 extra_tiles: Optional[Iterable[Tile]] = None) -> bytes:
    """Copy of ``frame`` with private areas painted over: rectangles,
    whole tiles flagged by ``private_hook(col,row)``, and explicit
    ``extra_tiles`` (e.g. Decision.mask_tiles, which includes sticky
    formerly-private tiles). The caller runs this on the frame it is
    about to hand to vision. This module never transmits frames."""
    _check_frame(frame, width, height)
    if not 0 <= fill <= 255:
        raise ValueError("fill must be 0-255")
    out = bytearray(frame)
    tiles = set(extra_tiles or ())
    if private_hook is not None:
        tiles |= private_tile_set(width, height, tile_size,
                                  None, private_hook)
    for (c, r) in tiles:
        x0, y0 = c * tile_size, r * tile_size
        x1, y1 = min(width, x0 + tile_size), min(height, y0 + tile_size)
        if x1 <= x0 or y1 <= y0:
            continue
        paint = bytes([fill]) * (x1 - x0)
        for yy in range(y0, y1):
            start = yy * width + x0
            out[start:start + (x1 - x0)] = paint
    for rect in private_rects or ():
        x, y, w, h = rect
        x0, y0 = max(0, x), max(0, y)
        x1, y1 = min(width, x + w), min(height, y + h)
        if x1 <= x0 or y1 <= y0:
            continue
        paint = bytes([fill]) * (x1 - x0)
        for yy in range(y0, y1):
            start = yy * width + x0
            out[start:start + (x1 - x0)] = paint
    return bytes(out)


# --------------------------------------------------------------------------
# Battery-aware threshold
# --------------------------------------------------------------------------

def battery_scale(battery_level: Optional[float], charging: bool = False) -> float:
    """Threshold multiplier. ``battery_level`` is 0.0-1.0 (values >1 read as %)."""
    if battery_level is None or charging:
        return 1.0
    if isinstance(battery_level, bool) \
            or not isinstance(battery_level, (int, float)) \
            or not math.isfinite(battery_level):
        return 4.0          # unknown battery: highest bar, not lowest
    level = battery_level / 100.0 if battery_level > 1.0 else battery_level
    level = min(1.0, max(0.0, level))
    if level >= 0.50:
        return 1.0
    if level >= 0.20:
        return 1.6
    if level >= 0.10:
        return 2.5
    return 4.0


# --------------------------------------------------------------------------
# Core comparison (stateless)
# --------------------------------------------------------------------------

def _compare_fingerprints(prev_fp: bytes, curr_fp: bytes, cols: int, rows: int,
                          private: frozenset, config: Config,
                          scale: float) -> dict:
    total = cols * rows
    public = total - len(private)
    changed = []
    private_changed = False
    for idx in range(total):
        base = idx * 3
        if (abs(curr_fp[base] - prev_fp[base]) >= config.mean_delta
                or abs(curr_fp[base + 1] - prev_fp[base + 1]) >= config.half_delta
                or abs(curr_fp[base + 2] - prev_fp[base + 2]) >= config.half_delta):
            tile = (idx % cols, idx // cols)
            if tile in private:
                private_changed = True       # noted as a boolean, never located
            else:
                changed.append(tile)
    ratio = len(changed) / public if public else 0.0
    eff_ratio = config.change_ratio * scale
    eff_min = max(1, math.ceil(config.min_changed_tiles * scale))
    candidate = bool(changed) and ratio >= eff_ratio and len(changed) >= eff_min
    # A single tile can still matter on a tiny surface; ratio covers that
    # only if min tiles does not block it, so keep min as the guard it is.
    return {
        "changed": changed,
        "private_changed": private_changed,
        "ratio": ratio,
        "public": public,
        "total": total,
        "eff_ratio": eff_ratio,
        "eff_min": eff_min,
        "candidate": candidate,
        "urgent": ratio >= config.urgent_ratio,
    }


def _decision_from(result: dict, config: Config, scale: float,
                   needs_vision: bool, reason: str,
                   tree_unchanged: Optional[bool], pending: int,
                   digest: str, mask_tiles: Tuple[Tile, ...] = (),
                   sticky_count: int = 0) -> Decision:
    changed = result["changed"]
    reported = tuple(changed[:config.max_reported_tiles])
    return Decision(
        needs_vision=needs_vision,
        reason=reason,
        changed_ratio=result["ratio"],
        changed_count=len(changed),
        changed_tiles=reported,
        detail_truncated=len(changed) > len(reported),
        total_tiles=result["total"],
        public_tiles=result["public"],
        private_change_present=result["private_changed"],
        tree_unchanged=tree_unchanged,
        effective_change_ratio=result["eff_ratio"],
        effective_min_changed_tiles=result["eff_min"],
        battery_scale=scale,
        pending_count=pending,
        frame_digest=digest,
        mask_tiles=tuple(sorted(mask_tiles)),
        sticky_private_count=sticky_count,
    )


def compare(prev_frame: bytes, curr_frame: bytes, width: int, height: int,
            config: Config = Config(),
            prev_tree: Optional[str] = None, curr_tree: Optional[str] = None,
            tree_reliable: bool = True,
            private_rects: Optional[Iterable[Rect]] = None,
            private_hook: Optional[Callable[[int, int], bool]] = None,
            battery_level: Optional[float] = None,
            charging: bool = False) -> Decision:
    """Stateless one-shot comparison (no hysteresis; see ScreenPatchDiffer)."""
    cols, rows = grid_size(width, height, config.tile_size)
    private = private_tile_set(width, height, config.tile_size,
                               private_rects, private_hook)
    scale = battery_scale(battery_level, charging)
    prev_fp = tile_fingerprints(prev_frame, width, height,
                                config.tile_size, config.sample_step)
    curr_fp = tile_fingerprints(curr_frame, width, height,
                                config.tile_size, config.sample_step)
    digest = public_frame_digest(curr_fp, private, cols)
    mask = tuple(sorted(private))

    prev_td, curr_td = tree_digest(prev_tree), tree_digest(curr_tree)
    tree_same = None
    if prev_td is not None and curr_td is not None:
        tree_same = prev_td == curr_td
    if tree_same and tree_reliable:
        result = _compare_fingerprints(prev_fp, curr_fp, cols, rows,
                                       private, config, scale)
        # Still report how much pixels moved, but the answer is skip.
        return _decision_from(result, config, scale, False,
                              "tree_unchanged", True, 0, digest, mask)

    result = _compare_fingerprints(prev_fp, curr_fp, cols, rows,
                                   private, config, scale)
    if result["public"] == 0:
        return _decision_from(result, config, scale, False,
                              "all_private", tree_same, 0, digest, mask)
    if result["candidate"]:
        return _decision_from(result, config, scale, True,
                              "changed", tree_same, 0, digest, mask)
    if result["private_changed"] and not result["changed"]:
        reason = "private_only_change"
    elif result["changed"] and scale > 1.0:
        # Would it have passed at the normal bar? Say so honestly.
        normal = _compare_fingerprints(prev_fp, curr_fp, cols, rows,
                                       private, config, 1.0)
        reason = "below_battery_raised_bar" if normal["candidate"] \
            else "below_threshold"
    elif result["changed"]:
        reason = "below_threshold"
    else:
        reason = "no_change"
    return _decision_from(result, config, scale, False, reason,
                          tree_same, 0, digest, mask)


# --------------------------------------------------------------------------
# Stateful differ: reference frame + hysteresis
# --------------------------------------------------------------------------

@dataclass
class ScreenPatchDiffer:
    """Feed frames in order; ask each time whether vision must re-encode."""

    config: Config = field(default_factory=Config)
    _width: int = 0
    _height: int = 0
    _ref_fp: Optional[bytes] = None
    _ref_tree_digest: Optional[str] = None
    _pending: int = 0
    _sticky_private: frozenset = frozenset()
    _next_reason: Optional[str] = None

    def reset(self) -> None:
        self._width = self._height = 0
        self._ref_fp = None
        self._ref_tree_digest = None
        self._pending = 0
        self._sticky_private = frozenset()
        self._next_reason = None

    def clear_sticky_private(self) -> None:
        """Caller asserts formerly-private content is gone (e.g. the
        surface navigated away). Clears sticky tiles and invalidates
        the reference, so the next frame re-encodes from scratch
        instead of trusting a baseline built under masking."""
        self._sticky_private = frozenset()
        self._ref_fp = None
        self._ref_tree_digest = None
        self._pending = 0
        self._next_reason = "sticky_cleared"

    def observe(self, frame: bytes, width: int, height: int,
                tree_text: Optional[str] = None,
                tree_reliable: bool = True,
                private_rects: Optional[Iterable[Rect]] = None,
                private_hook: Optional[Callable[[int, int], bool]] = None,
                battery_level: Optional[float] = None,
                charging: bool = False) -> Decision:
        cfg = self.config
        _check_frame(frame, width, height)
        cols, rows = grid_size(width, height, cfg.tile_size)
        current_private = private_tile_set(width, height, cfg.tile_size,
                                           private_rects, private_hook)
        size_changed = (self._ref_fp is not None
                        and (width, height) != (self._width, self._height))
        if size_changed:
            self._sticky_private = frozenset()
        # Sticky: a tile once private stays masked/excluded until the
        # caller clears it. Removing a rect (classification flicker,
        # keyboard closing) must not promote its content to the public
        # baseline or into the next encode unmasked.
        private = current_private | self._sticky_private
        self._sticky_private = frozenset(private)
        sticky_count = len(private - current_private)
        mask = tuple(sorted(private))
        scale = battery_scale(battery_level, charging)
        # sample_step stays constant for the life of a reference: changing
        # it mid-stream would make fingerprints incomparable. Low battery
        # raises the bar instead (see battery_scale).
        curr_fp = tile_fingerprints(frame, width, height,
                                    cfg.tile_size, cfg.sample_step)
        digest = public_frame_digest(curr_fp, private, cols)
        curr_td = tree_digest(tree_text)

        if self._ref_fp is None or (width, height) != (self._width, self._height):
            reason = self._next_reason or (
                "first_frame" if self._ref_fp is None else "size_changed")
            self._next_reason = None
            self._accept(curr_fp, curr_td, width, height)
            total = cols * rows
            public = total - len(private)
            if public == 0:
                # Nothing public to encode: never request vision on a
                # fully-private surface (reference still accepted).
                return Decision(
                    needs_vision=False, reason="all_private",
                    changed_ratio=0.0, changed_count=0, changed_tiles=(),
                    total_tiles=total, public_tiles=0,
                    tree_unchanged=None,
                    effective_change_ratio=cfg.change_ratio * scale,
                    effective_min_changed_tiles=max(
                        1, math.ceil(cfg.min_changed_tiles * scale)),
                    battery_scale=scale, frame_digest=digest,
                    mask_tiles=mask, sticky_private_count=sticky_count)
            return Decision(
                needs_vision=True, reason=reason, changed_ratio=1.0,
                changed_count=public, changed_tiles=(),
                detail_truncated=True, total_tiles=total,
                public_tiles=public,
                tree_unchanged=None, effective_change_ratio=cfg.change_ratio * scale,
                effective_min_changed_tiles=max(
                    1, math.ceil(cfg.min_changed_tiles * scale)),
                battery_scale=scale, frame_digest=digest,
                mask_tiles=mask, sticky_private_count=sticky_count)

        tree_same = None
        if curr_td is not None and self._ref_tree_digest is not None:
            tree_same = curr_td == self._ref_tree_digest
        result = _compare_fingerprints(self._ref_fp, curr_fp, cols, rows,
                                       private, cfg, scale)

        if tree_same and tree_reliable:
            # Tree says nothing changed: skip vision, accept as new reference
            # so background animation does not accumulate into a later trigger.
            self._accept(curr_fp, curr_td, width, height)
            return _decision_from(result, cfg, scale, False,
                                  "tree_unchanged", True, 0, digest,
                                  mask, sticky_count)

        if result["candidate"]:
            self._pending += 1
            if result["urgent"] or self._pending >= cfg.confirm_frames:
                pending = self._pending
                self._accept(curr_fp, curr_td, width, height)
                return _decision_from(result, cfg, scale, True,
                                      "changed_urgent" if result["urgent"]
                                      else "changed",
                                      tree_same, pending, digest,
                                      mask, sticky_count)
            # Hold: keep the old reference so a sustained change still
            # counts next frame, and a transient one simply disappears.
            return _decision_from(result, cfg, scale, False,
                                  "hysteresis_hold", tree_same,
                                  self._pending, digest,
                                  mask, sticky_count)

        # Not a candidate: clear the streak, keep the public reference
        # (gradual change must accumulate), but quietly refresh private
        # tiles in the reference so private churn never builds up.
        self._pending = 0
        if private:
            merged = bytearray(self._ref_fp)
            for (c, r) in private:
                base = (r * cols + c) * 3
                merged[base:base + 3] = curr_fp[base:base + 3]
            self._ref_fp = bytes(merged)
            if curr_td != self._ref_tree_digest:
                # Reference moved without a matching tree snapshot:
                # the old tree digest no longer describes it.
                self._ref_tree_digest = None
        if result["public"] == 0:
            reason = "all_private"
        elif result["private_changed"] and not result["changed"]:
            reason = "private_only_change"
        elif result["changed"] and scale > 1.0:
            normal = _compare_fingerprints(self._ref_fp, curr_fp, cols, rows,
                                           private, cfg, 1.0)
            reason = "below_battery_raised_bar" if normal["candidate"] \
                else "below_threshold"
        elif result["changed"]:
            reason = "below_threshold"
        else:
            reason = "no_change"
        return _decision_from(result, cfg, scale, False, reason,
                              tree_same, 0, digest, mask, sticky_count)

    def _accept(self, fp: bytes, td: Optional[str], width: int, height: int) -> None:
        self._ref_fp = fp
        # Digest and reference must be accepted together: accepting a
        # frame without tree text invalidates any older tree digest,
        # so a later identical tree cannot shortcut across the gap.
        self._ref_tree_digest = td
        self._width, self._height = width, height
        self._pending = 0
