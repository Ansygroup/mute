#!/usr/bin/env python3
"""Render a phone-shaped Arabic sample screen so the OCR benchmark has an image
to read when his real screenshots are not in the repo.

It is deliberately shaped like the settings screen in his app - an Arabic label
with a Latin value underneath, one grey secondary line - because that is the
case that matters. It is NOT a substitute for his real screenshots: if you have
them, pass --image to the benchmark instead and the numbers mean more.

Requires arabic-reshaper and python-bidi, because PIL does not shape Arabic.
"""
import argparse
import os
import urllib.request

FONT_URLS = [
    "https://raw.githubusercontent.com/googlefonts/noto-fonts/main/hinted/ttf/"
    "NotoNaskhArabic/NotoNaskhArabic-Regular.ttf",
]
FONT_PATHS = [
    "/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf",
    "/usr/share/fonts/opentype/noto/NotoNaskhArabic-Regular.ttf",
]

ROWS = [
    ("مين بيرد", "deepseek"),
    ("كلمة التنبيه", "live"),
    ("الصوت", "en-US,ar-JO"),
    ("ربط اللابتوب", "http://127.0.0.1:8765"),
    ("البطارية", "مقيِّد"),
]
HEADER = "الإعدادات"
GREY = "الموديل الأصلي، ومفيش حاجة اتعلمت على الموبايل ده"
RESET = "إعادة ضبط زيرو"


def find_font(out_dir):
    for p in FONT_PATHS:
        if os.path.exists(p):
            return p
    dest = os.path.join(out_dir, "NotoNaskhArabic-Regular.ttf")
    if os.path.exists(dest):
        return dest
    for url in FONT_URLS:
        try:
            os.makedirs(out_dir, exist_ok=True)
            if not url.startswith("https://"):
                raise SystemExit("refusing to fetch %r: https only" % url)
            urllib.request.urlretrieve(url, dest)  # nosec B310 - https is asserted on the line above and the URLs are constants
            if os.path.getsize(dest) > 10000:
                return dest
        except Exception as e:
            print("font fetch failed: %s" % e)
    raise SystemExit("no Arabic font found; install fonts-noto-core")


RAQM = None


def _raqm():
    global RAQM
    if RAQM is None:
        try:
            from PIL import features
            RAQM = features.check("raqm")
        except Exception:
            RAQM = False
    return RAQM


def shape(text):
    """Pillow with Raqm shapes and applies bidi itself; doing it by hand on top
    of that reverses the text twice, which is exactly the bug this replaced.
    Without Raqm, reshape + bidi is the only way to get joined, ordered glyphs."""
    if _raqm():
        return text
    import arabic_reshaper
    from bidi.algorithm import get_display
    return get_display(arabic_reshaper.reshape(text))


def draw_ar(d, xy, text, font, fill, anchor="ra"):
    kw = {"direction": "rtl"} if _raqm() else {}
    d.text(xy, shape(text), font=font, fill=fill, anchor=anchor, **kw)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="bench/assets/sample-ar.png")
    ap.add_argument("--changed", default="",
                    help="also write a second screen differing in one row, for "
                         "the changed-region measurement")
    ap.add_argument("--xml", default="",
                    help="also write a uiautomator-shaped hierarchy for the "
                         "same screen, for the accessibility-path measurement")
    args = ap.parse_args()
    from PIL import Image, ImageDraw, ImageFont

    out_dir = os.path.dirname(os.path.abspath(args.out)) or "."
    font_path = find_font(out_dir)
    W, H = 1080, 2400
    img = Image.new("RGB", (W, H), (18, 20, 26))
    d = ImageDraw.Draw(img)
    f_head = ImageFont.truetype(font_path, 54)
    f_label = ImageFont.truetype(font_path, 40)
    f_value = ImageFont.truetype(font_path, 34)
    f_grey = ImageFont.truetype(font_path, 30)
    latin_path = next((p for p in [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
    ] if os.path.exists(p)), font_path)
    f_latin = ImageFont.truetype(latin_path, 34)

    draw_ar(d, (W - 60, 120), HEADER, f_head, (240, 240, 245))
    y = 260
    for label, value in ROWS:
        d.rounded_rectangle([60, y, W - 60, y + 200], radius=40,
                            fill=(30, 33, 42))
        draw_ar(d, (W - 100, y + 60), label, f_label, (235, 235, 240))
        d.text((100, y + 120), value, font=f_latin, fill=(200, 200, 210),
               anchor="la")
        y += 240
    d.rounded_rectangle([60, y, W - 60, y + 220], radius=40, fill=(30, 33, 42))
    draw_ar(d, (W - 100, y + 50), RESET, f_label, (230, 90, 90))
    draw_ar(d, (W - 100, y + 130), GREY, f_grey, (150, 152, 160))
    os.makedirs(out_dir, exist_ok=True)
    img.save(args.out)
    print("wrote %s using %s" % (args.out, font_path))

    if args.changed:
        # same screen, one row's value different: that is the region a real
        # phone would have to re-read
        img2 = Image.new("RGB", (W, H), (18, 20, 26))
        d2 = ImageDraw.Draw(img2)
        draw_ar(d2, (W - 60, 120), HEADER, f_head, (240, 240, 245))
        y = 260
        for i, (label, value) in enumerate(ROWS):
            d2.rounded_rectangle([60, y, W - 60, y + 200], radius=40,
                                 fill=(30, 33, 42))
            draw_ar(d2, (W - 100, y + 60), label, f_label, (235, 235, 240))
            if i == 1:                      # «live» becomes «مكتوم»
                value = "muted"
            d2.text((100, y + 120), value, font=f_latin, fill=(200, 200, 210),
                    anchor="la")
            y += 240
        d2.rounded_rectangle([60, y, W - 60, y + 220], radius=40, fill=(30, 33, 42))
        draw_ar(d2, (W - 100, y + 50), RESET, f_label, (230, 90, 90))
        draw_ar(d2, (W - 100, y + 130), GREY, f_grey, (150, 152, 160))
        img2.save(args.changed)
        print("wrote %s (one row changed)" % args.changed)

    if args.xml:
        # The cheap path: a hierarchy of the same controls. This is the shape
        # uiautomator dumps; parsing and querying it is what we can measure on a
        # machine with no device attached.
        nodes = ['<?xml version="1.0" encoding="UTF-8"?>',
                 '<hierarchy rotation="0">']
        y = 260
        for label, value in ROWS:
            nodes.append('  <node class="android.widget.TextView" text="%s" '
                         'bounds="[%d,%d][%d,%d]" clickable="false"/>'
                         % (label, W - 100, y + 60, W - 100, y + 120))
            nodes.append('  <node class="android.widget.TextView" text="%s" '
                         'bounds="[100,%d][500,%d]" clickable="false"/>'
                         % (value, y + 120, y + 160))
            y += 240
        nodes.append('</hierarchy>')
        with open(args.xml, "w", encoding="utf-8") as f:
            f.write("\n".join(nodes))
        print("wrote %s" % args.xml)


if __name__ == "__main__":
    main()
