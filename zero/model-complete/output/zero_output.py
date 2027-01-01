#!/usr/bin/env python3
"""Zero output stage — original glue code, local only, free only.

Implements the `media-gen` skill (engine/skills.rs, expert "studio")
as a sidecar next to the Rust core, the same pattern as
voice/zero_voice.py. Nothing is uploaded; no account, key or money.

Honest scope, per output kind:
  text     real local LLM generation (llama.cpp + a local GGUF model)
           when present; otherwise a labelled template fallback.
  audio    real local TTS (piper, via voice/zero_voice.py) -> MP3.
  image    programmatic drawing (PIL): geometry + typography.
           NOT diffusion / NOT AI image generation.
  video    programmatic frame composition (PIL frames -> ffmpeg)
           with the TTS track muxed in. NOT AI video generation.
  docx     python-docx.  xlsx  openpyxl.
  pptx     hand-written OOXML zip (no python-pptx on this machine).
  pdf      hand-written minimal PDF (no reportlab on this machine).

Usage:
  zero_output.py all --out DIR [--topic "..."]
  zero_output.py status
Every run prints one JSON object: per-output ok, seconds, bytes,
sha256, method and honesty label. A manifest.json is written to DIR.
"""
import argparse
import hashlib
import json
import math
import os
import subprocess
import sys
import time
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape as xml_escape

ROOT = Path(__file__).resolve().parent.parent          # mute-local-complete/
HOME = Path.home()
LLAMA = HOME / "workspace/local-llm/bin/llama-b13709/llama-completion"
MODELS = [
    HOME / "workspace/local-llm/models/qwen2.5-0.5b-instruct-q4_k_m.gguf",
    HOME / "workspace/local-llm/models/Qwen3.5-0.8B-Q4_K_M.gguf",
]
VOICE_PY = ROOT / "voice/.venv/bin/python"
VOICE_SCRIPT = ROOT / "voice/zero_voice.py"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

TOPIC_EN = ("Zero is a small AI that runs on the user's own computer. "
            "It creates text, voice, images, video and documents locally, "
            "with nothing uploaded and no account needed.")
TOPIC_AR = ("زيرو ذكاء صغير يشتغل على جهاز المستخدم نفسه، "
            "ويصنع النص والصوت والصورة والفيديو والمستندات محليًا، "
            "من غير ما يرفع أي شيء لأي خدمة.")


def sha256_of(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def record(results, kind, path, seconds, method, honesty, extra=None):
    r = {"kind": kind, "file": path.name, "ok": path.exists() and path.stat().st_size > 0,
         "seconds": round(seconds, 3),
         "bytes": path.stat().st_size if path.exists() else 0,
         "sha256": sha256_of(path) if path.exists() else None,
         "method": method, "honesty": honesty}
    if extra:
        r.update(extra)
    results.append(r)
    return r


# ---------------- text: real local LLM generation ----------------

def gen_text_llm() -> tuple[str, str]:
    """Returns (text, method). Raises if no local model/binary."""
    model = next((m for m in MODELS if m.exists()), None)
    if not LLAMA.exists() or model is None:
        raise FileNotFoundError("llama-completion or local GGUF model missing")
    prompt = ("<|im_start|>system\nYou are Zero, a small local AI. "
              "Answer directly, no preamble.<|im_end|>\n"
              "<|im_start|>user\nWrite a short paragraph (4 sentences) in English "
              "introducing Zero: a small AI that runs on the user's own computer "
              "and creates text, voice, images, video and documents locally, "
              "with nothing uploaded.<|im_end|>\n<|im_start|>assistant\n")
    env = dict(os.environ, LD_LIBRARY_PATH=str(LLAMA.parent))
    out = subprocess.run(
        [str(LLAMA), "-m", str(model), "--no-display-prompt",
         "--no-conversation", "--reasoning", "off", "-n", "140",
         "-t", "2", "--temp", "0.7", "-p", prompt],
        capture_output=True, text=True, timeout=900, env=env,
        stdin=subprocess.DEVNULL)
    text = out.stdout.strip()
    for stop in ("<|im_end|>", "<|endoftext|>"):
        text = text.split(stop)[0].strip()
    if out.returncode != 0 or len(text) < 40:
        raise RuntimeError(f"llama-completion rc={out.returncode} out={text[:120]!r}")
    if text[-1] not in ".!?":  # token cap can cut mid-sentence; keep whole ones
        cut = max(text.rfind(". "), text.rfind("! "), text.rfind("? "))
        if cut > 40:
            text = text[:cut + 1]
    return text, f"local LLM generation: llama.cpp + {model.name} (CPU, on-device)"


def make_text(out_dir: Path, results) -> str:
    t0 = time.time()
    try:
        body, method = gen_text_llm()
        honesty = "real generation by a local model; quality is small-model quality"
    except Exception as e:  # labelled fallback, never silently faked
        body, method = TOPIC_EN, f"template fallback (LLM unavailable: {e})"
        honesty = "NOT model generation: fixed template text"
    doc = ("ZERO — local output stage\n"
           "=========================\n\n"
           f"{body}\n\n"
           f"[{TOPIC_AR}]\n\n"
           f"Method: {method}.\n"
           "Nothing was uploaded; no account, key or payment was used.\n")
    p = out_dir / "zero-text.txt"
    p.write_text(doc, encoding="utf-8")
    record(results, "text", p, time.time() - t0, method, honesty,
           {"chars": len(doc)})
    return body


# ---------------- audio: real local TTS (piper) ----------------

def make_audio(out_dir: Path, results, spoken_en: str):
    """Arabic + English MP3 via the existing voice sidecar."""
    made = {}
    for lang, text in (("ar", TOPIC_AR), ("en", spoken_en)):
        t0 = time.time()
        wav = out_dir / f"zero-voice-{lang}.wav"
        mp3 = out_dir / f"zero-voice-{lang}.mp3"
        r = subprocess.run([str(VOICE_PY), str(VOICE_SCRIPT), "speak",
                            "--text", text, "--lang", lang, "--out", str(wav)],
                           capture_output=True, text=True, timeout=600)
        info = {}
        try:
            info = json.loads(r.stdout.strip().splitlines()[-1])
        except Exception:
            pass
        if r.returncode != 0 or not wav.exists():
            record(results, f"audio-{lang}", mp3, time.time() - t0,
                   "piper TTS via voice/zero_voice.py",
                   f"FAILED: rc={r.returncode} {r.stdout[-200:]} {r.stderr[-200:]}")
            continue
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(wav),
                        "-codec:a", "libmp3lame", "-q:a", "3", str(mp3)],
                       check=True, timeout=300)
        dur = probe_duration(mp3)
        record(results, f"audio-{lang}", mp3, time.time() - t0,
               f"local TTS: piper ({info.get('voice', lang)}) -> ffmpeg MP3",
               "real speech synthesis by a local model; not a human recording",
               {"duration_s": dur, "sidecar": info})
        wav.unlink(missing_ok=True)
        made[lang] = mp3
    return made


def probe_duration(p: Path):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries",
                        "format=duration", "-of", "csv=p=0", str(p)],
                       capture_output=True, text=True)
    try:
        return round(float(r.stdout.strip()), 2)
    except Exception:
        return None


# ---------------- image + video: programmatic drawing ----------------
# Black-room language Ansy approved for Mute: one warm light, dashed
# route, typography/geometry only, no people. Drawn, not diffused.

WARM = (255, 176, 92)
INK = (238, 232, 222)
DIM = (150, 142, 130)


def _font(size, bold=False):
    from PIL import ImageFont
    return ImageFont.truetype(FONT_BOLD if bold else FONT, size)


def _room(w, h, t=1.0):
    """Dark room, one warm radial light, floor line. t in [0,1] = reveal."""
    from PIL import Image, ImageDraw, ImageFilter
    img = Image.new("RGB", (w, h), (8, 7, 6))
    cx, cy = int(w * 0.72), int(h * 0.34)
    # Glow on a quarter-size canvas, upscaled: smooth falloff, no banding.
    sw, sh = w // 4, h // 4
    glow = Image.new("RGB", (sw, sh), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    r = (sh * (0.95 + 0.08 * math.sin(t * math.pi)))
    for i in range(60, 0, -1):
        rr = r * i / 60
        k = (1 - i / 60) ** 2 * 0.6
        gd.ellipse([cx / 4 - rr, cy / 4 - rr, cx / 4 + rr, cy / 4 + rr],
                   fill=(int(WARM[0] * k), int(WARM[1] * k), int(WARM[2] * k)))
    glow = glow.resize((w, h), Image.BICUBIC).filter(ImageFilter.GaussianBlur(6))
    img = Image.blend(img, glow, 0.92)
    d = ImageDraw.Draw(img)
    horizon = int(h * 0.78)
    d.line([(0, horizon), (w, horizon)], fill=(52, 46, 38), width=2)
    # light source dot + soft pool on the floor
    d.ellipse([cx - 7, cy - 7, cx + 7, cy + 7], fill=(255, 214, 160))
    d.ellipse([cx - int(w * 0.16), horizon - 10, cx + int(w * 0.16), horizon + 26],
              fill=(46, 34, 20))
    return img, d, (cx, cy), horizon


def _route(d, w, h, progress=1.0):
    """Dashed route from lower-left up to the light (the one carried motif)."""
    pts = []
    for i in range(101):
        u = i / 100
        x = w * (0.10 + 0.62 * u)
        y = h * (0.72 - 0.38 * (u ** 1.6)) + math.sin(u * math.pi * 2.2) * h * 0.03
        pts.append((x, y))
    n = max(2, int(len(pts) * progress))
    dash = 3  # short dashes: 3 points on, 3 off
    for i in range(n - 1):
        if (i // dash) % 2 == 0:
            d.line([pts[i], pts[i + 1]], fill=WARM, width=4)
    x, y = pts[n - 1]
    d.ellipse([x - 8, y - 8, x + 8, y + 8], outline=WARM, width=3)
    return pts


def make_image(out_dir: Path, results):
    t0 = time.time()
    w, h = 1920, 1080
    img, d, (cx, cy), horizon = _room(w, h)
    _route(d, w, h, 1.0)
    d.text((120, 130), "ZERO", font=_font(150, bold=True), fill=INK)
    d.text((126, 310), "local output stage", font=_font(54), fill=WARM)
    d.text((126, 392), "text · voice · image · video · documents",
           font=_font(40), fill=DIM)
    d.text((126, 452), "drawn on this machine — nothing uploaded",
           font=_font(34), fill=DIM)
    labels = ["text", "voice", "image", "video", "docs"]
    for i, lab in enumerate(labels):
        x = 126 + i * 250
        y = horizon + 70
        d.rounded_rectangle([x, y, x + 210, y + 74], radius=18,
                            outline=(90, 78, 60), width=2)
        tw = d.textlength(lab, font=_font(36))
        d.text((x + (210 - tw) / 2, y + 16), lab, font=_font(36), fill=INK)
    p = out_dir / "zero-image.png"
    img.save(p, optimize=True)
    record(results, "image", p, time.time() - t0,
           "programmatic drawing with PIL (geometry + typography)",
           "NOT AI/diffusion image generation: code-drawn poster, no people",
           {"width": w, "height": h})
    return p


def make_video(out_dir: Path, results, audio_mp3: Path | None):
    """Frame composition: route draws itself, words arrive, TTS muxed."""
    t0 = time.time()
    w, h, fps = 1280, 720, 24
    dur = probe_duration(audio_mp3) if audio_mp3 else None
    seconds = min(max(dur or 8.0, 6.0), 20.0)
    frames = int(seconds * fps)
    p = out_dir / "zero-video.mp4"
    cmd = ["ffmpeg", "-y", "-v", "error",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}",
           "-r", str(fps), "-i", "-"]
    if audio_mp3:
        cmd += ["-i", str(audio_mp3)]
    cmd += ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20",
            "-preset", "medium"]
    if audio_mp3:
        cmd += ["-c:a", "aac", "-b:a", "128k", "-shortest"]
    cmd += [str(p)]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    words = ["text", "voice", "image", "video", "documents"]
    for f in range(frames):
        u = f / max(frames - 1, 1)
        img, d, _, horizon = _room(w, h, t=u)
        _route(d, w, h, progress=min(1.0, u * 1.25))
        fade = min(1.0, u * 4)
        ink = tuple(int(c * fade) for c in INK)
        d.text((80, 80), "ZERO", font=_font(104, bold=True), fill=ink)
        d.text((84, 205), "local output stage", font=_font(38), fill=WARM)
        shown = words[: max(0, int(u * len(words) * 1.15))]
        if shown:
            d.text((84, 270), " · ".join(shown), font=_font(32), fill=DIM)
        if u > 0.82:
            d.text((84, horizon + 46), "made on this machine — nothing uploaded",
                   font=_font(28), fill=DIM)
        proc.stdin.write(img.tobytes())
    proc.stdin.close()
    rc = proc.wait(timeout=600)
    if rc != 0:
        raise RuntimeError(f"ffmpeg rc={rc}")
    record(results, "video", p, time.time() - t0,
           f"PIL frames ({frames} @ {fps}fps, {w}x{h}) -> ffmpeg libx264"
           + (" + TTS audio muxed (aac)" if audio_mp3 else ", silent"),
           "NOT AI video generation: programmatic frame composition/animation",
           {"width": w, "height": h, "fps": fps, "frames": frames,
            "duration_s": probe_duration(p)})
    return p


# ---------------- documents ----------------

def _rows(results):
    return [[r["kind"], r["file"], str(r["bytes"]), f"{r['seconds']:.2f}",
             r["method"]] for r in results]


def make_docx(out_dir, results, body_en):
    t0 = time.time()
    from docx import Document
    from docx.shared import Pt, RGBColor
    doc = Document()
    h = doc.add_heading("Zero — local output stage", level=0)
    doc.add_paragraph(body_en)
    p = doc.add_paragraph(TOPIC_AR)
    p.alignment = 2  # right
    doc.add_heading("What was made, and how (honestly)", level=1)
    table = doc.add_table(rows=1, cols=5)
    table.style = "Light Grid Accent 1"
    for i, t in enumerate(["Kind", "File", "Bytes", "Seconds", "Method"]):
        table.rows[0].cells[i].text = t
    for row in _rows(results):
        cells = table.add_row().cells
        for i, v in enumerate(row):
            cells[i].text = v
    doc.add_heading("Honest limits", level=1)
    for line in [
        "Text and voice are real local model generation (small models, CPU).",
        "The image is code-drawn geometry/typography, not diffusion.",
        "The video is programmatic frame composition, not AI video generation.",
        "Nothing was uploaded; no account, key, or payment was used.",
    ]:
        doc.add_paragraph(line, style="List Bullet")
    run = doc.add_paragraph().add_run(
        "Generated locally by output/zero_output.py (media-gen skill, studio expert).")
    run.font.size = Pt(9)
    run.font.color.rgb = RGBColor(0x66, 0x66, 0x66)
    p = out_dir / "zero-document.docx"
    doc.save(p)
    record(results, "docx", p, time.time() - t0,
           "python-docx (local library)", "real editable document")


def make_xlsx(out_dir, results):
    t0 = time.time()
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    from openpyxl.utils import get_column_letter
    wb = Workbook()
    ws = wb.active
    ws.title = "Zero outputs"
    head = ["Kind", "File", "Bytes", "Seconds", "SHA-256", "Method", "Honesty"]
    ws.append(head)
    fill = PatternFill("solid", fgColor="1F1B16")
    for c in ws[1]:
        c.font = Font(bold=True, color="FFB05C")
        c.fill = fill
    for r in results:
        ws.append([r["kind"], r["file"], r["bytes"], r["seconds"],
                   r["sha256"], r["method"], r["honesty"]])
    ws.append([])
    ws.append(["TOTAL (rows above)", "", f"=SUM(C2:C{1 + len(results)})",
               f"=SUM(D2:D{1 + len(results)})", "", "", ""])
    for i, width in enumerate([14, 26, 12, 10, 68, 52, 52], start=1):
        ws.column_dimensions[get_column_letter(i)].width = width
    ws.freeze_panes = "A2"
    p = out_dir / "zero-table.xlsx"
    wb.save(p)
    record(results, "xlsx", p, time.time() - t0,
           "openpyxl (local library), with live SUM formulas",
           "real editable spreadsheet")


def _slide_xml(title, lines, accent="FFB05C"):
    shapes = []
    def tx(sid, x, y, cx, cy, text, size, bold, color):
        return (f'<p:sp><p:nvSpPr><p:cNvPr id="{sid}" name="t{sid}"/>'
                f'<p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>'
                f'<a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
                f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>'
                f'<p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p>'
                f'<a:r><a:rPr lang="en" sz="{size}" b="{1 if bold else 0}">'
                f'<a:solidFill><a:srgbClr val="{color}"/></a:solidFill></a:rPr>'
                f'<a:t>{xml_escape(text)}</a:t></a:r></a:p></p:txBody></p:sp>')
    shapes.append(tx(2, 685800, 457200, 10820400, 914400, title, 4000, True, "EEE8DE"))
    y = 1600200
    for line in lines:
        shapes.append(tx(3 + y // 1000, 685800, y, 10820400, 640080,
                         line, 2000, False, "CFC8BA"))
        y += 685800
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
            'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
            '<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="0B0A08"/></a:solidFill>'
            '<a:effectLst/></p:bgPr></p:bg><p:spTree>'
            '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
            '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/>'
            '<a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
            + "".join(shapes) + '</p:spTree></p:cSld></p:sld>')


def make_pptx(out_dir, results, body_en):
    """Hand-written OOXML (python-pptx is not installed here)."""
    t0 = time.time()
    slides = [
        ("ZERO — local output stage",
         [body_en[:220], "Nothing uploaded. No account. No payment."]),
        ("What Zero made here",
         [f"{r['kind']}: {r['file']} ({r['bytes']} bytes, {r['seconds']:.2f}s)"
          for r in results[:6]]),
        ("Honest limits",
         ["Text + voice: real local model generation (small, CPU).",
          "Image: code-drawn, not diffusion.",
          "Video: frame composition, not AI video generation.",
          "Documents: real editable files, written locally."]),
    ]
    n = len(slides)
    rels_ns = "http://schemas.openxmlformats.org/package/2006/relationships"
    pres_rels = "".join(
        f'<Relationship Id="rId{i + 2}" Type="http://schemas.openxmlformats.org/'
        f'officeDocument/2006/relationships/slide" Target="slides/slide{i + 1}.xml"/>'
        for i in range(n))
    sld_ids = "".join(f'<p:sldId id="{256 + i}" r:id="rId{i + 2}"/>' for i in range(n))
    overrides = "".join(
        f'<Override PartName="/ppt/slides/slide{i + 1}.xml" ContentType='
        f'"application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
        for i in range(n))
    parts = {
        "[Content_Types].xml":
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
            + overrides + '</Types>',
        "_rels/.rels":
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            f'<Relationships xmlns="{rels_ns}">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>'
            '</Relationships>',
        "ppt/presentation.xml":
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            '<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
            'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
            f'<p:sldIdLst>{sld_ids}</p:sldIdLst>'
            '<p:sldSz cx="12192000" cy="6858000"/></p:presentation>',
        "ppt/_rels/presentation.xml.rels":
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            f'<Relationships xmlns="{rels_ns}">{pres_rels}</Relationships>',
    }
    for i, (title, lines) in enumerate(slides):
        parts[f"ppt/slides/slide{i + 1}.xml"] = _slide_xml(title, lines)
    p = out_dir / "zero-slides.pptx"
    with zipfile.ZipFile(p, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in parts.items():
            z.writestr(name, data)
    record(results, "pptx", p, time.time() - t0,
           "hand-written OOXML zip (python-pptx not installed)",
           "real presentation file; simple text slides, no theme art",
           {"slides": n})


def make_pdf(out_dir, results, body_en):
    """Hand-written minimal PDF (reportlab is not installed here)."""
    t0 = time.time()
    lines = [("ZERO - local output stage", 22, True), ("", 12, False)]
    words, cur = body_en.split(), ""
    for w_ in words:
        if len(cur) + len(w_) > 88:
            lines.append((cur, 12, False)); cur = w_
        else:
            cur = f"{cur} {w_}".strip()
    if cur:
        lines.append((cur, 12, False))
    lines += [("", 12, False), ("What was made, and how (honestly)", 15, True)]
    for r in results:
        lines.append((f"- {r['kind']}: {r['file']}  {r['bytes']} bytes  "
                      f"{r['seconds']:.2f}s", 11, False))
        lines.append((f"    {r['method']}", 10, False))
    lines += [("", 12, False),
              ("Image = code-drawn, not diffusion. Video = frame composition,",
               11, False),
              ("not AI video generation. Nothing was uploaded.", 11, False)]
    stream = ["BT"]
    y = 770
    for text, size, bold in lines:
        safe = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        safe = safe.encode("latin-1", "replace").decode("latin-1")
        stream.append(f"/{'F2' if bold else 'F1'} {size} Tf 56 {y} Td ({safe}) Tj "
                      f"-56 {-y} Td")
        y -= size + 9
    stream.append("ET")
    content = "\n".join(stream).encode("latin-1")
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
        b"/Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>",
        b"<< /Length " + str(len(content)).encode() + b" >>\nstream\n"
        + content + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, obj in enumerate(objs, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += (f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\n"
            f"startxref\n{xref}\n%%EOF\n").encode()
    p = out_dir / "zero-document.pdf"
    p.write_bytes(bytes(out))
    record(results, "pdf", p, time.time() - t0,
           "hand-written minimal PDF (reportlab not installed)",
           "real PDF, one page, Latin text only (no Arabic shaping)")


# ---------------- driver ----------------

def status():
    return {"ok": True, "local_only": True, "skill": "media-gen (studio)",
            "llama_completion": LLAMA.exists(),
            "models": [str(m) for m in MODELS if m.exists()],
            "voice_sidecar": VOICE_SCRIPT.exists() and VOICE_PY.exists(),
            "ffmpeg": bool(__import__("shutil").which("ffmpeg")),
            "note": "image=code-drawn, video=frame composition; "
                    "text/voice=real local models"}


def run_all(out_dir: Path):
    out_dir.mkdir(parents=True, exist_ok=True)
    results = []
    body_en = make_text(out_dir, results)
    # Speak a short fixed English line (the LLM paragraph can be long);
    # the Arabic line is the same meaning. Both are labelled in manifest.
    spoken_en = ("Zero runs on your own computer. It makes text, voice, "
                 "images, video and documents locally, with nothing uploaded.")
    audio = make_audio(out_dir, results, spoken_en)
    make_image(out_dir, results)
    make_video(out_dir, results, audio.get("en") or audio.get("ar"))
    make_docx(out_dir, results, body_en)
    make_xlsx(out_dir, results)
    make_pptx(out_dir, results, body_en)
    make_pdf(out_dir, results, body_en)
    manifest = {"ok": all(r["ok"] for r in results), "local_only": True,
                "skill": "media-gen", "expert": "studio",
                "generated_by": "output/zero_output.py",
                "outputs": results,
                "total_seconds": round(sum(r["seconds"] for r in results), 3),
                "total_bytes": sum(r["bytes"] for r in results)}
    (out_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return manifest


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["all", "status"])
    ap.add_argument("--out", default=str(ROOT / "output" / "out"))
    a = ap.parse_args()
    if a.cmd == "status":
        print(json.dumps(status(), ensure_ascii=False))
        return 0
    m = run_all(Path(a.out))
    print(json.dumps(m, ensure_ascii=False, indent=2))
    return 0 if m["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
