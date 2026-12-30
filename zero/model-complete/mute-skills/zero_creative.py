#!/usr/bin/env python3
"""Zero creative skills — original, local, inspired-not-copied.

Three light skills:
  ui-pattern       brief -> original UI pattern recommendations +
                   a generated HTML wireframe (no copied UIs/brands)
  content-template topic -> original post / reel-script / carousel
                   templates filled with the user's own topic
  explainer        script lines -> scenes rendered as code-drawn
                   frames + ffmpeg MP4 (no paid video API)

Stdlib + PIL + ffmpeg only. Nothing leaves the machine.
"""
import argparse, hashlib, html, json, os, subprocess, sys, textwrap, time

PATTERNS = [
    ("single-focus", "One primary action, everything else quiet",
     ["chat", "assistant", "voice", "focus", "محادثة", "مساعد", "صوت"],
     ["composer at bottom", "one primary button", "status line, no chrome"]),
    ("card-feed", "Scannable cards, one idea per card",
     ["feed", "news", "list", "posts", "أخبار", "قائمة", "منشورات"],
     ["card title + one line", "thumbnail left", "pull to refresh"]),
    ("dashboard-grid", "At-a-glance tiles with one hero number",
     ["dashboard", "stats", "analytics", "لوحة", "إحصائيات", "أرقام"],
     ["hero metric tile", "2-col tile grid", "sparkline, no chart junk"]),
    ("step-flow", "One step per screen, progress always visible",
     ["setup", "onboarding", "form", "wizard", "إعداد", "تسجيل", "نموذج"],
     ["progress dots", "one question per screen", "back always available"]),
    ("player-first", "Media fills the screen, controls on demand",
     ["video", "player", "media", "فيديو", "مشغل"],
     ["full-bleed media", "tap to reveal controls", "caption safe zone"]),
    ("two-pane", "List left, detail right (tablet/desktop)",
     ["mail", "files", "notes", "بريد", "ملفات", "ملاحظات"],
     ["search on top", "selected row highlighted", "detail actions in header"]),
]

def ui_pattern(brief, out):
    t0 = time.time(); os.makedirs(out, exist_ok=True)
    low = brief.lower()
    scored = sorted(PATTERNS, key=lambda p: -sum(1 for k in p[2] if k in low))
    top = scored[:3]
    name, why, _, parts = top[0]
    rows = "\n".join(f"<div class=card>{html.escape(p)}</div>" for p in parts)
    doc = f"""<!doctype html><meta charset=utf-8><title>Zero wireframe</title>
<style>body{{font-family:system-ui;background:#111;color:#eee;margin:0;padding:24px}}
.phone{{max-width:390px;margin:auto;border:1px solid #444;border-radius:28px;padding:20px}}
.card{{background:#1d1d1f;border-radius:16px;padding:18px;margin:12px 0}}
.primary{{background:#d99a2b;color:#111;text-align:center;font-weight:700}}</style>
<div class=phone><h2>{html.escape(brief[:60])}</h2><p>{html.escape(why)}</p>{rows}
<div class="card primary">Primary action</div></div>"""
    path = os.path.join(out, "wireframe.html"); open(path, "w").write(doc)
    return {"ok": True, "skill": "ui-pattern", "brief": brief,
            "recommended": [{"pattern": p[0], "why": p[1], "parts": p[3]} for p in top],
            "wireframe": path, "bytes": os.path.getsize(path),
            "elapsed_s": round(time.time() - t0, 3),
            "note": "original patterns, no copied UI/brand/assets"}

def content_template(topic, out):
    t0 = time.time(); os.makedirs(out, exist_ok=True)
    post = (f"{topic}\n\nالمشكلة ببساطة: …\nالحل في ٣ خطوات:\n١) …\n٢) …\n٣) …\n"
            f"النتيجة: …\nسؤال لكم: إيه أصعب خطوة؟")
    reel = [{"t": "0-3s", "hook": f"لو {topic} بيضيع وقتك، اسمع ده"},
             {"t": "3-15s", "body": "المشكلة بمثال واحد حقيقي"},
             {"t": "15-40s", "body": "٣ خطوات، كل خطوة لقطة وحدة"},
             {"t": "40-50s", "cta": "جرّب الخطوة الأولى النهاردة وقولنا النتيجة"}]
    carousel = [f"الغلاف: {topic}", "المشكلة", "خطوة ١", "خطوة ٢", "خطوة ٣",
                "النتيجة + سؤال"]
    data = {"topic": topic, "post": post, "reel_script": reel, "carousel": carousel}
    path = os.path.join(out, "content-templates.json")
    open(path, "w").write(json.dumps(data, ensure_ascii=False, indent=2))
    return {"ok": True, "skill": "content-template", **data, "file": path,
            "bytes": os.path.getsize(path), "elapsed_s": round(time.time() - t0, 3),
            "note": "original templates; fill with your own material, no copied content"}

def explainer(script, out, title="Explainer"):
    from PIL import Image, ImageDraw, ImageFont
    t0 = time.time(); os.makedirs(out, exist_ok=True)
    lines = [l.strip() for l in script.replace("؛", "\n").splitlines() if l.strip()]
    if not lines: lines = [script.strip() or title]
    W, H = 1280, 720
    def font(size):
        for p in ["/usr/share/fonts/truetype/noto/NotoSansArabic-Bold.ttf",
                  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]:
            if os.path.exists(p): return ImageFont.truetype(p, size)
        return ImageFont.load_default()
    frames = []
    for i, line in enumerate(lines):
        img = Image.new("RGB", (W, H), (16, 16, 18)); d = ImageDraw.Draw(img)
        d.rectangle([0, H - 14, int(W * (i + 1) / len(lines)), H], fill=(217, 154, 43))
        d.text((64, 56), title[:48], font=font(40), fill=(217, 154, 43))
        y = 240
        for part in textwrap.wrap(line, 34)[:5]:
            d.text((64, y), part, font=font(54), fill=(240, 240, 240)); y += 76
        d.text((64, H - 90), f"{i+1} / {len(lines)}", font=font(32), fill=(150, 150, 150))
        fp = os.path.join(out, f"frame-{i:02d}.png"); img.save(fp); frames.append(fp)
    listing = os.path.join(out, "frames.txt")
    with open(listing, "w") as f:
        for fp in frames: f.write(f"file '{os.path.abspath(fp)}'\nduration 3\n")
        f.write(f"file '{os.path.abspath(frames[-1])}'\n")
    mp4 = os.path.join(out, "explainer.mp4")
    r = subprocess.run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", listing,
                        "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
                        "-t", str(len(lines) * 3), "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                        "-r", "30", "-c:a", "aac", mp4],
                       capture_output=True, text=True)
    if r.returncode != 0:
        return {"ok": False, "skill": "explainer", "error": r.stderr[-500:]}
    dur = len(lines) * 3
    return {"ok": True, "skill": "explainer", "scenes": len(lines),
            "duration_s": dur, "video": mp4, "bytes": os.path.getsize(mp4),
            "sha256": hashlib.sha256(open(mp4, "rb").read()).hexdigest(),
            "elapsed_s": round(time.time() - t0, 3),
            "note": "code-drawn scenes + silent audio track; add voiceover in Mute voice stage; not AI video generation"}

def main():
    ap = argparse.ArgumentParser(); sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ["ui-pattern", "content-template", "explainer"]:
        p = sub.add_parser(name); p.add_argument("--out", required=True)
        p.add_argument("--brief", default=""); p.add_argument("--topic", default="")
        p.add_argument("--script", default=""); p.add_argument("--title", default="Explainer")
    a = ap.parse_args()
    if a.cmd == "ui-pattern": res = ui_pattern(a.brief or "app", a.out)
    elif a.cmd == "content-template": res = content_template(a.topic or "موضوع", a.out)
    else: res = explainer(a.script, a.out, a.title)
    print(json.dumps(res, ensure_ascii=False))

if __name__ == "__main__":
    main()
