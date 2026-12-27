#!/usr/bin/env python3
"""Production tasks under load, local synthetic only, nothing published:
video, PDF, PowerPoint, documents, spreadsheets, images, audio.
3 variants each = 21 jobs, pool of 4. Quality checked per artifact."""
import hashlib, io, json, math, resource, struct, subprocess, time, wave, zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "artifacts"
OUT.mkdir(exist_ok=True)

def sha_bytes(b): return hashlib.sha256(b).hexdigest()

# ---------- generators ----------
def gen_video(v):
    path = OUT / f"video-{v}.mp4"
    dur = 2 + v
    cmd = ["ffmpeg", "-y", "-v", "error",
           "-f", "lavfi", "-i", f"testsrc2=size=640x360:rate=24:duration={dur}",
           "-f", "lavfi", "-i", f"sine=frequency={440 + v * 110}:duration={dur}",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
           "-shortest", str(path)]
    subprocess.run(cmd, check=True, capture_output=True)
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries",
         "format=duration,size:stream=codec_type,width,height",
         "-of", "json", str(path)], check=True, capture_output=True, text=True)
    info = json.loads(probe.stdout)
    streams = info["streams"]
    quality = {
        "duration_s": float(info["format"]["duration"]),
        "has_video": any(s["codec_type"] == "video" for s in streams),
        "has_audio": any(s["codec_type"] == "audio" for s in streams),
        "width": next((s.get("width") for s in streams if s["codec_type"] == "video"), None),
    }
    ok = quality["has_video"] and quality["has_audio"] and quality["width"] == 640 \
        and abs(quality["duration_s"] - dur) < 0.6
    return path, quality, ok

def gen_pdf(v):
    from PIL import Image, ImageDraw
    pages = []
    for p in range(3 + v):
        img = Image.new("RGB", (1240, 1754), "white")
        d = ImageDraw.Draw(img)
        d.rectangle([0, 0, 1240, 180], fill=(20, 90, 60))
        d.text((60, 70), f"Mute synthetic report {v} - page {p + 1}", fill="white")
        for row in range(12):
            y = 280 + row * 110
            d.rectangle([60, y, 60 + (row * 73 + v * 111) % 1000, y + 46],
                        fill=(120, 200, 150))
            d.text((60, y + 56), f"metric {row}: {(row * 37 + v * 13) % 100}", fill="black")
        pages.append(img)
    path = OUT / f"report-{v}.pdf"
    pages[0].save(path, "PDF", save_all=True, append_images=pages[1:])
    raw = path.read_bytes()
    quality = {"pages_expected": len(pages), "magic_pdf": raw[:4] == b"%PDF",
               "page_markers": raw.count(b"/Type /Page") + raw.count(b"/Type/Page")}
    return path, quality, quality["magic_pdf"] and quality["page_markers"] >= len(pages)

PPTX_CT = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>{slides}<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>"""
RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>"""
THEME = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Synthetic"><a:themeElements><a:clrScheme name="s"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="4F81BD"/></a:accent1><a:accent2><a:srgbClr val="C0504D"/></a:accent2><a:accent3><a:srgbClr val="9BBB59"/></a:accent3><a:accent4><a:srgbClr val="8064A2"/></a:accent4><a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme><a:fontScheme name="s"><a:majorFont><a:latin typeface="Calibri"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme><a:fmtScheme name="s"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>"""
MASTER = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>"""
MASTER_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>"""
LAYOUT = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"""
LAYOUT_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>"""
SLIDE_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>"""

def slide_xml(title, body):
    return f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" cy="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="274638"/><a:ext cx="8229600" cy="1143000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en" sz="3200"/><a:t>{escape(title)}</a:t></a:r></a:p><a:p><a:r><a:rPr lang="en" sz="1800"/><a:t>{escape(body)}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"""

def gen_pptx(v):
    n = 4 + v
    path = OUT / f"deck-{v}.pptx"
    slides_ct = "".join(
        f'<Override PartName="/ppt/slides/slide{i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
        for i in range(n))
    sld_ids = "".join(f'<p:sldId id="{256 + i}" r:id="rId{i + 2}"/>' for i in range(n))
    presentation = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>{sld_ids}</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>"""
    pres_rels = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
                 '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
                 '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>']
    for i in range(n):
        pres_rels.append(f'<Relationship Id="rId{i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide{i + 1}.xml"/>')
    pres_rels.append("</Relationships>")
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", PPTX_CT.format(slides=slides_ct))
        z.writestr("_rels/.rels", RELS)
        z.writestr("ppt/presentation.xml", presentation)
        z.writestr("ppt/_rels/presentation.xml.rels", "".join(pres_rels))
        z.writestr("ppt/theme/theme1.xml", THEME)
        z.writestr("ppt/slideMasters/slideMaster1.xml", MASTER)
        z.writestr("ppt/slideMasters/_rels/slideMaster1.xml.rels", MASTER_RELS)
        z.writestr("ppt/slideLayouts/slideLayout1.xml", LAYOUT)
        z.writestr("ppt/slideLayouts/_rels/slideLayout1.xml.rels", LAYOUT_RELS)
        for i in range(n):
            z.writestr(f"ppt/slides/slide{i + 1}.xml",
                       slide_xml(f"Mute synthetic deck {v} slide {i + 1}",
                                 f"speed {(i * 17 + v * 7) % 100} cost {(i * 29) % 100}"))
            z.writestr(f"ppt/slides/_rels/slide{i + 1}.xml.rels", SLIDE_RELS)
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        slide_count = sum(1 for x in names
                          if x.startswith("ppt/slides/slide") and x.endswith(".xml"))
        text_ok = b"Mute synthetic deck" in z.read("ppt/slides/slide1.xml")
        bad = z.testzip()
    quality = {"slides": slide_count, "slides_expected": n,
               "text_present": text_ok, "zip_ok": bad is None}
    return path, quality, slide_count == n and text_ok and bad is None

def gen_docx(v):
    path = OUT / f"doc-{v}.docx"
    paras = "".join(
        f"<w:p><w:r><w:t>Mute synthetic document {v} paragraph {i}: "
        f"evidence metric {(i * 31 + v) % 100}.</w:t></w:r></w:p>"
        for i in range(20 + v * 5))
    document = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{paras}</w:body></w:document>"""
    ct = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"""
    rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"""
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", ct)
        z.writestr("_rels/.rels", rels)
        z.writestr("word/document.xml", document)
    with zipfile.ZipFile(path) as z:
        body = z.read("word/document.xml")
        quality = {"paragraphs": body.count(b"<w:p>"),
                   "text_present": b"Mute synthetic document" in body,
                   "zip_ok": z.testzip() is None}
    return path, quality, quality["text_present"] and quality["zip_ok"]

def gen_xlsx(v):
    from openpyxl import Workbook, load_workbook
    path = OUT / f"sheet-{v}.xlsx"
    wb = Workbook(); ws = wb.active; ws.title = "metrics"
    ws.append(["task", "speed", "cost", "context"])
    rows = 200 + v * 100
    for i in range(rows):
        ws.append([f"task-{i}", (i * 17 + v) % 100, (i * 29) % 100, (i * 43) % 100])
    ws2 = wb.create_sheet("summary")
    ws2.append(["total_rows", rows])
    wb.save(path)
    wb2 = load_workbook(path, read_only=True)
    quality = {"sheets": wb2.sheetnames,
               "rows": wb2["metrics"].max_row, "rows_expected": rows + 1}
    wb2.close()
    return path, quality, quality["rows"] == rows + 1 and len(quality["sheets"]) == 2

def gen_image(v):
    from PIL import Image, ImageDraw
    img = Image.new("RGB", (1280, 720), (245, 248, 245))
    d = ImageDraw.Draw(img)
    d.text((40, 30), f"Mute synthetic chart {v}", fill="black")
    for i in range(10):
        h = 80 + ((i * 67 + v * 91) % 480)
        d.rectangle([60 + i * 120, 660 - h, 140 + i * 120, 660],
                    fill=(30 + i * 18, 150, 90))
    path = OUT / f"chart-{v}.png"
    img.save(path)
    with Image.open(path) as chk:
        quality = {"size": list(chk.size), "mode": chk.mode, "format": chk.format}
    return path, quality, quality["size"] == [1280, 720] and quality["format"] == "PNG"

def gen_audio(v):
    path = OUT / f"audio-{v}.wav"
    rate = 22050; dur = 2 + v
    frames = []
    for i in range(rate * dur):
        t = i / rate
        env = 0.5 + 0.5 * math.sin(2 * math.pi * 0.5 * t)
        val = int(12000 * env * math.sin(2 * math.pi * (330 + v * 55) * t))
        frames.append(struct.pack("<h", val))
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
        w.writeframes(b"".join(frames))
    with wave.open(str(path), "rb") as w:
        n = w.getnframes(); raw = w.readframes(n)
        samples = struct.unpack(f"<{n}h", raw)
        rms = math.sqrt(sum(s * s for s in samples) / max(1, n))
        peak = max(abs(s) for s in samples)
        quality = {"duration_s": n / w.getframerate(), "rate": w.getframerate(),
                   "rms": round(rms, 1), "peak": peak,
                   "clipping": peak >= 32767, "silence": rms < 10}
    ok = abs(quality["duration_s"] - dur) < 0.05 and not quality["clipping"] \
        and not quality["silence"]
    return path, quality, ok

GEN = {"video": gen_video, "pdf": gen_pdf, "pptx": gen_pptx, "docx": gen_docx,
       "xlsx": gen_xlsx, "image": gen_image, "audio": gen_audio}

def run_job(job):
    kind, v = job
    t0 = time.perf_counter()
    try:
        path, quality, ok = GEN[kind](v)
        raw = path.read_bytes()
        return {"kind": kind, "variant": v, "ok": ok, "quality": quality,
                "file": path.name, "bytes": len(raw), "sha256": sha_bytes(raw),
                "elapsed_s": time.perf_counter() - t0, "defects": [] if ok else ["quality_check_failed"]}
    except Exception as e:  # defect recorded, never hidden
        return {"kind": kind, "variant": v, "ok": False, "quality": {},
                "file": None, "bytes": 0, "sha256": None,
                "elapsed_s": time.perf_counter() - t0,
                "defects": [f"{type(e).__name__}: {e}"]}

def main():
    jobs = [(kind, v) for kind in GEN for v in range(3)]
    started = time.perf_counter()
    cpu0 = resource.getrusage(resource.RUSAGE_SELF)
    child0 = resource.getrusage(resource.RUSAGE_CHILDREN)
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(run_job, jobs))
    wall = time.perf_counter() - started
    cpu1 = resource.getrusage(resource.RUSAGE_SELF)
    child1 = resource.getrusage(resource.RUSAGE_CHILDREN)
    by_kind = {}
    for kind in GEN:
        rs = [r for r in results if r["kind"] == kind]
        by_kind[kind] = {
            "jobs": len(rs), "ok": sum(1 for r in rs if r["ok"]),
            "mean_elapsed_s": sum(r["elapsed_s"] for r in rs) / len(rs),
            "total_bytes": sum(r["bytes"] for r in rs),
            "defects": [d for r in rs for d in r["defects"]],
        }
    out = {
        "production_tasks": "video/pdf/pptx/docx/xlsx/image/audio x3, pool 4, synthetic, nothing published",
        "jobs": len(results), "ok": sum(1 for r in results if r["ok"]),
        "wall_s": wall,
        "cpu_self_s": (cpu1.ru_utime + cpu1.ru_stime) - (cpu0.ru_utime + cpu0.ru_stime),
        "cpu_children_s": (child1.ru_utime + child1.ru_stime) - (child0.ru_utime + child0.ru_stime),
        "rss_self_kb": cpu1.ru_maxrss, "rss_children_kb": child1.ru_maxrss,
        "total_artifact_bytes": sum(r["bytes"] for r in results),
        "by_kind": by_kind, "results": results,
        "limits": "synthetic content only; no real footage/voice/design review; "
                  "pptx/docx are minimal OOXML validated by zip/XML checks, "
                  "not opened in PowerPoint/Word; video is test pattern + tone",
    }
    (ROOT / "production-results.json").write_bytes(
        json.dumps(out, ensure_ascii=False, sort_keys=True).encode() + b"\n")
    print(json.dumps({"jobs": out["jobs"], "ok": out["ok"], "wall_s": wall,
                      "by_kind": by_kind}, ensure_ascii=False, indent=2))

if __name__ == "__main__":
    main()
