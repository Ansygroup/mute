"""Deterministic SYNTHETIC screen frames for tests and bench.

Nothing here is a real screenshot. Frames are drawn rectangles that
stand in for a header, text lines and an image block, so labelled
cases (typing / scroll / video-like noise / private change) can be
checked without any real device, account or private data.
"""

from __future__ import annotations

import random
from typing import Tuple


def fill_rect(frame: bytearray, width: int, height: int,
              x: int, y: int, w: int, h: int, value: int) -> None:
    x0, y0 = max(0, x), max(0, y)
    x1, y1 = min(width, x + w), min(height, y + h)
    if x1 <= x0 or y1 <= y0:
        return
    paint = bytes([value]) * (x1 - x0)
    for yy in range(y0, y1):
        start = yy * width + x0
        frame[start:start + (x1 - x0)] = paint


def base_screen(width: int = 390, height: int = 844) -> bytes:
    """A fake app screen: dark header, text-line bars, one image block."""
    frame = bytearray([235]) * (width * height)
    fill_rect(frame, width, height, 0, 0, width, 64, 40)          # header
    fill_rect(frame, width, height, 16, 22, 120, 18, 220)         # title bar
    y = 96
    line = 0
    while y + 14 < height - 180:
        # Deterministic pseudo text: bars of varying length.
        bar_w = int(width * (0.55 + 0.35 * ((line * 37) % 10) / 10.0))
        fill_rect(frame, width, height, 16, y, bar_w, 12, 60)
        y += 34
        line += 1
    fill_rect(frame, width, height, 16, height - 160, width - 32, 120, 140)
    return bytes(frame)


def with_glyphs(frame: bytes, width: int, height: int, count: int,
                start_x: int = 16, y: int = 96) -> bytes:
    """Add ``count`` dark glyph blocks in a row (simulated typing)."""
    out = bytearray(frame)
    for i in range(count):
        fill_rect(out, width, height, start_x + i * 14, y, 10, 14, 20)
    return bytes(out)


def shift_up(frame: bytes, width: int, height: int, dy: int,
             fill: int = 235) -> bytes:
    """Scroll content up by ``dy`` pixels; new rows at the bottom."""
    if dy <= 0:
        return frame
    if dy >= height:
        return bytes([fill]) * (width * height)
    return frame[dy * width:] + bytes([fill]) * (dy * width)


def add_noise(frame: bytes, amplitude: int, seed: int) -> bytes:
    """Per-pixel uniform noise in [-amplitude, +amplitude], seeded."""
    rng = random.Random(seed)
    return bytes(
        min(255, max(0, px + rng.randint(-amplitude, amplitude)))
        for px in frame
    )


def random_region(frame: bytes, width: int, height: int,
                  rect: Tuple[int, int, int, int], seed: int) -> bytes:
    """Fill a rectangle with random pixels (video-like churn)."""
    rng = random.Random(seed)
    out = bytearray(frame)
    x, y, w, h = rect
    for yy in range(max(0, y), min(height, y + h)):
        start = yy * width + max(0, x)
        end = yy * width + min(width, x + w)
        out[start:end] = bytes(rng.randrange(256) for _ in range(end - start))
    return bytes(out)


def invert_region(frame: bytes, width: int, height: int,
                  rect: Tuple[int, int, int, int]) -> bytes:
    out = bytearray(frame)
    x, y, w, h = rect
    for yy in range(max(0, y), min(height, y + h)):
        for xx in range(max(0, x), min(width, x + w)):
            idx = yy * width + xx
            out[idx] = 255 - out[idx]
    return bytes(out)
