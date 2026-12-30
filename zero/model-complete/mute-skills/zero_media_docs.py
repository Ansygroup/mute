#!/usr/bin/env python3
"""Zero light skills: lawful video intake + local documents.

Original, Python-stdlib only (plus ffmpeg/ffprobe and the existing
local voice sidecar when present). No yt-dlp/LibreOffice code, no
cookies, no auth, no DRM/protected-stream circumvention.

Video: a link is only touched with explicit --consent --lawful.
Platform pages yield public metadata only; a direct media file the
user has rights to is downloaded with a size cap, then probed,
transcribed locally, summarised extractively and shrunk with ffmpeg.
A local file follows the same pipeline. Originals are never changed.

Documents: docx/xlsx/pptx are read as OOXML (zip+XML) with the
stdlib; PDF uses local pdftotext when present, else a small stdlib
text-stream extractor. Conversion writes txt/md/json (csv for xlsx
sheets). Summary is extractive: it cannot invent content.
"""
import argparse, csv, hashlib, html, io, ipaddress, json, math, os, re
import socket, subprocess, sys, time, urllib.parse, urllib.request
import xml.etree.ElementTree as ET, zipfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAX_DOWNLOAD = 200 * 1024 * 1024
MEDIA_EXT = {".mp4", ".mov", ".webm", ".mkv", ".m4v", ".mp3", ".m4a", ".wav", ".ogg"}

def emit(obj, code=0):
    print(json.dumps(obj, ensure_ascii=False)); return code

def sha256(p): return hashlib.sha256(Path(p).read_bytes()).hexdigest()

def summarize(text, top=3):
    parts = [s.strip() for s in re.split(r"(?<=[.!؟?])\s+|\n+", text) if len(s.strip()) >= 25]
    if not parts:
        return text.strip()[:400]
    words = lambda s: re.findall(r"[^\W_]{3,}", s.lower(), re.UNICODE)
    tf = Counter(w for s in parts for w in words(s))
    scored = sorted(range(len(parts)),
                    key=lambda i: (-(sum(tf[w] for w in words(parts[i])) / math.sqrt(max(1, len(words(parts[i]))))), i))
    return " ".join(parts[i] for i in sorted(scored[:top]))

def stats(text):
    return {"chars": len(text), "words": len(re.findall(r"\S+", text)),
            "lines": text.count("\n") + (1 if text else 0)}

# ---------------- documents ----------------
NS = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
      "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
      "s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
      "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships"}

def _texts(el, tag):
    return "".join(t.text or "" for t in el.iter(tag))

def read_docx(z):
    root = ET.fromstring(z.read("word/document.xml"))
    lines = []
    for p in root.iter(f"{{{NS['w']}}}p"):
        t = _texts(p, f"{{{NS['w']}}}t").strip()
        if t: lines.append(t)
    tables = []
    for tbl in root.iter(f"{{{NS['w']}}}tbl"):
        rows = []
        for tr in tbl.iter(f"{{{NS['w']}}}tr"):
            rows.append([_texts(tc, f"{{{NS['w']}}}t").strip()
                         for tc in tr.findall(f"{{{NS['w']}}}tc")])
        if rows: tables.append(rows)
    return "\n".join(lines), {"paragraphs": len(lines), "tables": tables}

def read_pptx(z):
    slides = []
    names = sorted((n for n in z.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)),
                   key=lambda n: int(re.search(r"\d+", n).group()))
    for i, name in enumerate(names, 1):
        root = ET.fromstring(z.read(name))
        texts = [t.text.strip() for t in root.iter(f"{{{NS['a']}}}t") if t.text and t.text.strip()]
        slides.append({"slide": i, "text": " ".join(texts)})
    return "\n".join(f"[{s['slide']}] {s['text']}" for s in slides), {"slides": slides}

def _col(ref):
    m = re.match(r"([A-Z]+)", ref or "A"); n = 0
    for c in m.group(1): n = n * 26 + ord(c) - 64
    return n - 1

def read_xlsx(z):
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        root = ET.fromstring(z.read("xl/sharedStrings.xml"))
        shared = [_texts(si, f"{{{NS['s']}}}t") for si in root.findall(f"{{{NS['s']}}}si")]
    wb = ET.fromstring(z.read("xl/workbook.xml"))
    rels = {}
    if "xl/_rels/workbook.xml.rels" in z.namelist():
        rr = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rels = {r.get("Id"): r.get("Target") for r in rr}
    sheets = []
    for sh in wb.iter(f"{{{NS['s']}}}sheet"):
        target = rels.get(sh.get(f"{{{NS['r']}}}id"), "").lstrip("/")
        path = target if target.startswith("xl/") else "xl/" + target
        if path not in z.namelist(): continue
        root = ET.fromstring(z.read(path)); rows = []
        for row in root.iter(f"{{{NS['s']}}}row"):
            cells = {}
            for c in row.findall(f"{{{NS['s']}}}c"):
                v = c.find(f"{{{NS['s']}}}v"); f = c.find(f"{{{NS['s']}}}f")
                isv = c.find(f"{{{NS['s']}}}is")
                val = ""
                if isv is not None: val = _texts(isv, f"{{{NS['s']}}}t")
                elif v is not None:
                    val = v.text or ""
                    if c.get("t") == "s" and val.isdigit() and int(val) < len(shared):
                        val = shared[int(val)]
                if f is not None and f.text: val = f"={f.text}" + (f" ({val})" if val else "")
                cells[_col(c.get("r"))] = val
            if cells: rows.append([cells.get(i, "") for i in range(max(cells) + 1)])
        sheets.append({"name": sh.get("name", "sheet"), "rows": rows})
    text = "\n".join(f"## {s['name']}\n" + "\n".join("\t".join(r) for r in s["rows"]) for s in sheets)
    return text, {"sheets": sheets}

def read_pdf(path):
    try:
        r = subprocess.run(["pdftotext", "-layout", str(path), "-"],
                           capture_output=True, timeout=60)
        if r.returncode == 0 and r.stdout.strip():
            return r.stdout.decode("utf-8", "replace"), {"engine": "pdftotext (local)"}
    except Exception:
        pass
    # Stdlib fallback: FlateDecode streams + Tj/TJ strings. Latin only,
    # no layout/OCR — labelled as such.
    import zlib
    data = Path(path).read_bytes(); out = []
    for m in re.finditer(rb"stream\r?\n(.*?)endstream", data, re.S):
        try: raw = zlib.decompress(m.group(1))
        except Exception: continue
        for s in re.findall(rb"\((?:\\.|[^\\()])*\)\s*Tj", raw):
            out.append(s[1:s.rfind(b")")].decode("latin-1", "replace"))
    return "\n".join(out), {"engine": "stdlib stream fallback (Latin, no layout/OCR)"}

def cmd_doc(args):
    t0 = time.time(); src = Path(args.input)
    if not src.is_file(): return emit({"ok": False, "error": "file not found"}, 2)
    ext = src.suffix.lower(); extra = {}
    try:
        if ext in (".docx", ".xlsx", ".pptx"):
            with zipfile.ZipFile(src) as z:
                text, extra = {".docx": read_docx, ".xlsx": read_xlsx, ".pptx": read_pptx}[ext](z)
        elif ext == ".pdf": text, extra = read_pdf(src)
        elif ext in (".txt", ".md", ".csv"):
            text = src.read_text(encoding="utf-8", errors="replace")
        else:
            return emit({"ok": False, "error": f"unsupported document type {ext}; use docx/xlsx/pptx/pdf/txt/md/csv"}, 2)
    except Exception as e:
        return emit({"ok": False, "error": f"could not open {ext}: {e}"}, 2)
    out_dir = Path(args.out); out_dir.mkdir(parents=True, exist_ok=True)
    fmt = args.format or ("csv" if ext == ".xlsx" else "md")
    converted = []
    if fmt == "csv" and extra.get("sheets"):
        for s in extra["sheets"]:
            p = out_dir / (src.stem + "-" + re.sub(r"[^\w-]+", "_", s["name"]) + ".csv")
            with p.open("w", newline="", encoding="utf-8") as fh:
                csv.writer(fh).writerows(s["rows"])
            converted.append(p)
    elif fmt == "json":
        p = out_dir / (src.stem + ".json")
        p.write_text(json.dumps({"source": src.name, "text": text, "structure": extra},
                                ensure_ascii=False, indent=2), encoding="utf-8"); converted.append(p)
    else:
        p = out_dir / (src.stem + "-" + ext.lstrip(".") + (".md" if fmt == "md" else ".txt"))
        p.write_text((f"# {src.name}\n\n" if fmt == "md" else "") + text + "\n", encoding="utf-8")
        converted.append(p)
    return emit({"ok": True, "skill": "document", "expert": "reader", "local_only": True,
                 "source": str(src), "format": ext.lstrip("."), "bytes": src.stat().st_size,
                 "sha256": sha256(src), **stats(text),
                 "summary": summarize(text), "summary_kind": "extractive",
                 "structure": {k: (len(v) if isinstance(v, list) else v) for k, v in extra.items()},
                 "converted": [{"file": str(p), "bytes": p.stat().st_size, "sha256": sha256(p)} for p in converted],
                 "seconds": round(time.time() - t0, 3),
                 "limits": "text/structure only; no layout fidelity, no OCR for scanned PDF, "
                           "xlsx formulas shown with cached values, macros never run"})

# ---------------- video ----------------
def public_url(url):
    u = urllib.parse.urlparse(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise ValueError("only http/https links")
    if u.username or u.password:
        raise ValueError("links with credentials are refused")
    if u.hostname.lower() in ("localhost",) or u.hostname.lower().endswith(".local"):
        raise ValueError("private/local addresses are refused")
    for info in socket.getaddrinfo(u.hostname, None):
        ip = ipaddress.ip_address(info[4][0])
        # 198.18.0.0/15 is the egress-proxy fake-IP range on this
        # device; RFC1918/loopback/link-local stay refused.
        if ip in ipaddress.ip_network("198.18.0.0/15"):
            continue
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            raise ValueError("private/local addresses are refused")
    return u

def fetch_meta(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mute-Zero/1.0 (metadata only)"})
    with urllib.request.urlopen(req, timeout=20) as r:
        ctype = r.headers.get_content_type(); final = r.geturl()
        body = r.read(600_000)
    meta = {"final_url": final, "content_type": ctype}
    if "html" in ctype:
        text = body.decode("utf-8", "replace")
        for key, pat in [("title", r'property="og:title" content="([^"]*)"'),
                         ("description", r'property="og:description" content="([^"]*)"'),
                         ("title", r"<title>([^<]*)</title>")]:
            m = re.search(pat, text, re.I)
            if m and key not in meta: meta[key] = html.unescape(m.group(1)).strip()
    return meta

def download_direct(url, dest):
    req = urllib.request.Request(url, headers={"User-Agent": "Mute-Zero/1.0"})
    total = 0
    with urllib.request.urlopen(req, timeout=30) as r, open(dest, "wb") as fh:
        while True:
            chunk = r.read(1 << 20)
            if not chunk: break
            total += len(chunk)
            if total > MAX_DOWNLOAD:
                fh.close(); Path(dest).unlink(missing_ok=True)
                raise ValueError(f"direct media over {MAX_DOWNLOAD} byte cap; refused")
            fh.write(chunk)
    return total

def probe(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries",
                        "stream=codec_type,codec_name,width,height", "-show_entries",
                        "format=duration,size", "-of", "json", str(path)],
                       capture_output=True, text=True, timeout=60)
    d = json.loads(r.stdout or "{}"); fmt = d.get("format", {})
    v = next((s for s in d.get("streams", []) if s.get("codec_type") == "video"), {})
    a = next((s for s in d.get("streams", []) if s.get("codec_type") == "audio"), {})
    return {"duration_s": float(fmt.get("duration", 0)), "size_bytes": int(fmt.get("size", 0)),
            "width": v.get("width", 0), "height": v.get("height", 0),
            "video_codec": v.get("codec_name", ""), "audio_codec": a.get("codec_name", "")}

def transcribe(path, out_dir):
    wav = out_dir / "audio-16k.wav"
    r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(path), "-vn", "-ac", "1",
                        "-ar", "16000", "-c:a", "pcm_s16le", str(wav)],
                       capture_output=True, text=True, timeout=300)
    if r.returncode != 0:
        return {"available": False, "note": "no audio stream or extract failed"}
    voice = ROOT / "voice"; py = voice / ".venv/bin/python"
    if not (voice / "zero_voice.py").is_file():
        return {"available": False, "note": "local voice sidecar not found"}
    cmd = [str(py if py.is_file() else sys.executable), str(voice / "zero_voice.py"),
           "transcribe", "--in", str(wav), "--lang", "auto"]
    env = {**os.environ, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"}
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=900, env=env)
    try:
        d = json.loads(r.stdout.strip().splitlines()[-1])
    except Exception:
        return {"available": False, "note": "local STT failed; nothing uploaded",
                "detail": (r.stderr or r.stdout)[-300:]}
    if not d.get("ok"):
        return {"available": False, "note": "local STT unavailable", "detail": str(d)[:300]}
    return {"available": True, "text": d.get("text", ""), "language": d.get("language", ""),
            "segments": d.get("segments", []), "transcribe_ms": d.get("transcribe_ms")}

def shrink(path, info, out_dir, target_mb):
    dur = max(0.1, info["duration_s"]); target = int(target_mb * 1_000_000)
    total_kbps = int(target * 8 * 0.96 / dur / 1000)
    audio = 64 if total_kbps > 400 else 32 if total_kbps > 160 else 16
    video = max(40, total_kbps - audio)
    cap = 1080 if video >= 2500 else 720 if video >= 1200 else 480 if video >= 600 else 360 if video >= 300 else 240
    out = out_dir / (Path(path).stem + f"-shrunk-{target_mb:g}mb.mp4")
    vf = f"scale='min(iw,iw*{cap}/ih)':-2,fps={30 if video >= 1200 else 24 if video >= 500 else 15}"
    r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(path), "-vf", vf,
                        "-c:v", "libx264", "-b:v", f"{video}k", "-maxrate", f"{video}k",
                        "-bufsize", f"{video * 2}k", "-c:a", "aac", "-b:a", f"{audio}k",
                        "-movflags", "+faststart", str(out)],
                       capture_output=True, text=True, timeout=900)
    if r.returncode != 0:
        return {"ok": False, "note": (r.stderr or "ffmpeg failed")[-300:]}
    return {"ok": True, "file": str(out), "bytes": out.stat().st_size,
            "target_bytes": target, "within_target": out.stat().st_size <= target,
            "video_kbps": video, "audio_kbps": audio, "sha256": sha256(out)}

def cmd_video(args):
    t0 = time.time()
    if not (args.consent and args.lawful):
        return emit({"ok": False, "held": True,
                     "error": "explicit user consent + lawful-use attestation required; nothing fetched"}, 3)
    out_dir = Path(args.out); out_dir.mkdir(parents=True, exist_ok=True)
    meta, src = {}, None
    try:
        if args.url:
            u = public_url(args.url); meta = fetch_meta(args.url)
            if Path(u.path).suffix.lower() in MEDIA_EXT or meta["content_type"].startswith(("video/", "audio/")):
                dest = out_dir / ("downloaded" + (Path(u.path).suffix.lower() or ".mp4"))
                meta["downloaded_bytes"] = download_direct(args.url, dest); src = dest
            else:
                return emit({"ok": True, "skill": "video", "expert": "eye", "mode": "link-metadata",
                             "metadata": meta, "summary": summarize(meta.get("description", "") or meta.get("title", "")),
                             "seconds": round(time.time() - t0, 3),
                             "limits": "platform/protected streams are never downloaded or circumvented; "
                                       "metadata only. Provide a local file or a direct media link you have rights to "
                                       "for transcription and shrink."})
        else:
            src = Path(args.input)
            if not src.is_file(): return emit({"ok": False, "error": "file not found"}, 2)
    except Exception as e:
        return emit({"ok": False, "error": str(e)}, 2)
    info = probe(src)
    if info["duration_s"] <= 0:
        return emit({"ok": False, "error": "could not probe media"}, 2)
    tr = transcribe(src, out_dir) if info["audio_codec"] else {"available": False, "note": "no audio"}
    text = tr.get("text", "")
    result = {"ok": True, "skill": "video", "expert": "eye", "local_only": True,
              "source": str(src), "metadata": meta, "probe": info,
              "transcript": text, "transcription": {k: v for k, v in tr.items() if k != "text"},
              "summary": summarize(text) if text else "No transcript; summary not invented.",
              "summary_kind": "extractive over local transcript",
              "seconds": round(time.time() - t0, 3),
              "limits": "no DRM/protected download, no cookies/auth; Arabic STT quality depends on "
                        "local whisper model; summary extractive"}
    if args.target_mb:
        result["shrink"] = shrink(src, info, out_dir, args.target_mb)
        result["seconds"] = round(time.time() - t0, 3)
    (out_dir / "video-report.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return emit(result)

def main():
    ap = argparse.ArgumentParser(); sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    d = sub.add_parser("doc"); d.add_argument("--in", dest="input", required=True)
    d.add_argument("--out", required=True); d.add_argument("--format", choices=["txt", "md", "json", "csv"])
    v = sub.add_parser("video"); v.add_argument("--url"); v.add_argument("--in", dest="input")
    v.add_argument("--out", required=True); v.add_argument("--consent", action="store_true")
    v.add_argument("--lawful", action="store_true"); v.add_argument("--target-mb", type=float)
    args = ap.parse_args()
    if args.cmd == "status":
        return emit({"ok": True, "skills": ["video", "document"], "local_only": True,
                     "ffmpeg": bool(__import__("shutil").which("ffmpeg")),
                     "pdftotext": bool(__import__("shutil").which("pdftotext")),
                     "voice_sidecar": (ROOT / "voice/zero_voice.py").is_file(),
                     "limits": "consent+lawful gate; metadata only for platform pages; no protected download"})
    return cmd_doc(args) if args.cmd == "doc" else cmd_video(args)

if __name__ == "__main__":
    raise SystemExit(main())
