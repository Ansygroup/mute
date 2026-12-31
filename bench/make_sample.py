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


def shape(text):
    import arabic_reshaper
    from bidi.algorithm import get_display
    return get_display(arabic_reshaper.reshape(text))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="bench/assets/sample-ar.png")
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

    d.text((W - 60, 120), shape(HEADER), font=f_head, fill=(240, 240, 245),
           anchor="ra")
    y = 260
    for label, value in ROWS:
        d.rounded_rectangle([60, y, W - 60, y + 200], radius=40,
                            fill=(30, 33, 42))
        d.text((W - 100, y + 60), shape(label), font=f_label,
               fill=(235, 235, 240), anchor="ra")
        d.text((100, y + 120), value, font=f_value, fill=(200, 200, 210),
               anchor="la")
        y += 240
    d.rounded_rectangle([60, y, W - 60, y + 220], radius=40, fill=(30, 33, 42))
    d.text((W - 100, y + 50), shape(RESET), font=f_label, fill=(230, 90, 90),
           anchor="ra")
    d.text((W - 100, y + 130), shape(GREY), font=f_grey, fill=(150, 152, 160),
           anchor="ra")
    os.makedirs(out_dir, exist_ok=True)
    img.save(args.out)
    print("wrote %s using %s" % (args.out, font_path))


if __name__ == "__main__":
    main()
