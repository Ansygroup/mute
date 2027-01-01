#!/usr/bin/env python3
"""Zero voice sidecar for Mute — original glue code, local only.

Speech in (STT) and speech out (TTS) for Mute's Zero voice skill.
Runs as a separate local process next to the Rust binary; the Rust
core stays std-only and zero-dependency, and no audio or text ever
leaves this machine (models are local files; after the one-time
model download every run is offline).

Engines (free, run as libraries in this sidecar process only):
  STT: faster-whisper (CTranslate2, int8 on CPU), model "base" by
       default, override with MUTE_VOICE_WHISPER_MODEL=tiny|small|...
  TTS: piper-tts (GPL-3.0-or-later, separate process) with local
       voices in models/: ar_JO-clartts-medium (CC BY 4.0, ClArTTS)
       and en_US-joe-medium (CC0).

Usage:
  zero_voice.py status
  zero_voice.py speak --text "..." [--lang auto|ar|en] --out out.wav
  zero_voice.py transcribe --in audio.wav [--lang ar|en|auto]

Every command prints one JSON object on stdout, including timings
measured inside this process (model load vs. actual work).
"""
import argparse
import json
import os
import sys
import time
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODELS = HERE / "models"
VOICES = {
    "ar": MODELS / "ar_JO-clartts-medium.onnx",
    "en": MODELS / "en_US-joe-medium.onnx",
}
WHISPER_NAME = os.environ.get("MUTE_VOICE_WHISPER_MODEL", "base").strip() or "base"
WHISPER_ROOT = MODELS / "whisper"


def emit(obj):
    print(json.dumps(obj, ensure_ascii=False))
    return 0


def fail(msg):
    print(json.dumps({"ok": False, "error": msg}, ensure_ascii=False))
    return 1


def detect_lang(text):
    arabic = sum(1 for c in text if "\u0600" <= c <= "\u06ff")
    latin = sum(1 for c in text if c.isascii() and c.isalpha())
    return "ar" if arabic >= latin and arabic > 0 else "en"


def whisper_snapshot():
    """Local snapshot dir for the configured model, if downloaded."""
    base = WHISPER_ROOT / f"models--Systran--faster-whisper-{WHISPER_NAME}" / "snapshots"
    if base.is_dir():
        for snap in sorted(base.iterdir()):
            if (snap / "model.bin").is_file():
                return snap
    return None


def cmd_status(_args):
    snap = whisper_snapshot()
    voices = {lang: {"path": str(p), "present": p.is_file(),
                     "bytes": p.stat().st_size if p.is_file() else 0}
              for lang, p in VOICES.items()}
    engines = {}
    for mod in ("faster_whisper", "piper_tts"):
        try:
            __import__(mod)
            engines[mod] = True
        except Exception as exc:  # noqa: BLE001 - report, don't crash
            engines[mod] = f"missing: {exc}"
    return emit({
        "ok": True, "local_only": True,
        "stt": {"engine": "faster-whisper", "model": WHISPER_NAME,
                "compute": "int8/cpu", "downloaded": snap is not None,
                "path": str(snap) if snap else None},
        "tts": {"engine": "piper-tts", "voices": voices},
        "engines_importable": engines,
        "note": "audio and text stay on this machine; first STT run "
                "downloads the whisper model once, then offline",
    })


def cmd_speak(args):
    text = (args.text or "").strip()
    if not text:
        return fail("text is required")
    if len(text) > 2000:
        return fail("text too long (max 2000 chars)")
    lang = detect_lang(text) if args.lang == "auto" else args.lang
    voice_path = VOICES.get(lang)
    if voice_path is None or not voice_path.is_file():
        return fail(f"voice for lang {lang} not present at {voice_path}")
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    t0 = time.perf_counter()
    from piper_tts import PiperVoice
    voice = PiperVoice.load(str(voice_path))
    t_load = time.perf_counter()
    with wave.open(str(out), "wb") as wav:
        voice.synthesize_wav(text, wav)
    t_done = time.perf_counter()
    with wave.open(str(out), "rb") as wav:
        frames, rate = wav.getnframes(), wav.getframerate()
    return emit({
        "ok": True, "lang": lang, "voice": voice_path.name,
        "out": str(out), "bytes": out.stat().st_size,
        "audio_seconds": round(frames / rate, 3) if rate else 0,
        "sample_rate": rate, "chars": len(text),
        "load_ms": round((t_load - t0) * 1000, 1),
        "synth_ms": round((t_done - t_load) * 1000, 1),
        "total_ms": round((t_done - t0) * 1000, 1),
    })


def cmd_transcribe(args):
    src = Path(args.audio_in)
    if not src.is_file():
        return fail(f"audio file not found: {src}")
    lang = None if args.lang == "auto" else args.lang
    snap = whisper_snapshot()
    t0 = time.perf_counter()
    from faster_whisper import WhisperModel
    model = WhisperModel(
        str(snap) if snap else WHISPER_NAME,
        device="cpu", compute_type="int8",
        cpu_threads=os.cpu_count() or 4,
        download_root=str(WHISPER_ROOT),
        local_files_only=snap is not None,
    )
    t_load = time.perf_counter()
    # Decode with the system ffmpeg (already on the machine) to
    # 16 kHz mono float32 ourselves: accepts wav/ogg/webm/mp3 from a
    # browser mic and avoids faster-whisper's PyAV version quirks.
    import subprocess

    import numpy as np
    proc = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(src),
         "-ac", "1", "-ar", "16000", "-f", "s16le", "-"],
        capture_output=True, timeout=120)
    if proc.returncode != 0 or not proc.stdout:
        return fail("ffmpeg could not decode audio: "
                    + proc.stderr.decode("utf-8", "replace")[:300])
    audio = np.frombuffer(proc.stdout, dtype=np.int16).astype(np.float32) / 32768.0
    segments, info = model.transcribe(
        audio, language=lang, beam_size=5, vad_filter=True)
    parts = []
    for seg in segments:
        parts.append({"start": round(seg.start, 2),
                      "end": round(seg.end, 2),
                      "text": seg.text.strip()})
    t_done = time.perf_counter()
    text = " ".join(p["text"] for p in parts).strip()
    audio_s = float(getattr(info, "duration", 0.0) or 0.0)
    work_s = t_done - t_load
    return emit({
        "ok": True, "text": text, "segments": parts,
        "language": info.language,
        "language_probability": round(float(info.language_probability), 3),
        "audio_seconds": round(audio_s, 3),
        "model": WHISPER_NAME,
        "load_ms": round((t_load - t0) * 1000, 1),
        "transcribe_ms": round(work_s * 1000, 1),
        "total_ms": round((t_done - t0) * 1000, 1),
        "realtime_factor": round(work_s / audio_s, 3) if audio_s else None,
    })


# ---- Resident warm daemon -------------------------------------------
# Preloads whisper + both piper voices once, serves loopback HTTP so
# each request skips Python start + model load (the cold cost).
#   zero_voice.py serve --port 18766
# POST /transcribe?lang=ar   raw audio body -> JSON transcript
# POST /speak {text,lang}    -> WAV bytes
# GET  /status               -> JSON with load timings
def cmd_serve(args):
    import io
    import subprocess
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer
    from urllib.parse import urlparse, parse_qs
    import numpy as np
    t0 = time.perf_counter()
    from faster_whisper import WhisperModel
    snap = whisper_snapshot()
    whisper = WhisperModel(str(snap) if snap else WHISPER_NAME,
        device="cpu", compute_type="int8",
        cpu_threads=os.cpu_count() or 4,
        download_root=str(WHISPER_ROOT), local_files_only=snap is not None)
    t_whisper = time.perf_counter()
    from piper_tts import PiperVoice
    voices = {lang: PiperVoice.load(str(path)) for lang, path in VOICES.items() if path.is_file()}
    t_voices = time.perf_counter()
    lock = threading.Lock()
    print(json.dumps({"ok": True, "resident": True, "port": args.port,
        "whisper_load_ms": round((t_whisper-t0)*1000,1),
        "voices_load_ms": round((t_voices-t_whisper)*1000,1)}), flush=True)
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def _send(self, code, body, ctype="application/json"):
            self.send_response(code)
            self.send_header("content-type", ctype)
            self.send_header("content-length", str(len(body)))
            self.end_headers(); self.wfile.write(body)
        def do_GET(self):
            if urlparse(self.path).path == "/status":
                self._send(200, json.dumps({"ok": True, "resident": True,
                    "model": WHISPER_NAME, "voices": sorted(voices)}).encode())
            else:
                self._send(404, b'{"ok":false}')
        def do_POST(self):
            u = urlparse(self.path)
            body = self.rfile.read(int(self.headers.get("content-length") or 0))
            try:
                with lock:
                    if u.path == "/transcribe":
                        lang = parse_qs(u.query).get("lang", ["auto"])[0]
                        lang = None if lang == "auto" else lang
                        t = time.perf_counter()
                        proc = subprocess.run(["ffmpeg","-v","error","-i","pipe:0",
                            "-ac","1","-ar","16000","-f","s16le","-"],
                            input=body, capture_output=True, timeout=120)
                        if proc.returncode != 0 or not proc.stdout:
                            return self._send(400, json.dumps({"ok":False,"error":"ffmpeg decode failed"}).encode())
                        audio = np.frombuffer(proc.stdout, dtype=np.int16).astype(np.float32)/32768.0
                        segments, info = whisper.transcribe(audio, language=lang, beam_size=5, vad_filter=True)
                        parts = [{"start": round(s.start,2), "end": round(s.end,2), "text": s.text.strip()} for s in segments]
                        work = time.perf_counter()-t
                        self._send(200, json.dumps({"ok": True, "resident": True,
                            "text": " ".join(x["text"] for x in parts).strip(),
                            "segments": parts, "language": info.language,
                            "language_probability": round(float(info.language_probability),3),
                            "audio_seconds": round(float(info.duration or 0),3),
                            "model": WHISPER_NAME, "load_ms": 0,
                            "transcribe_ms": round(work*1000,1),
                            "total_ms": round(work*1000,1)}, ensure_ascii=False).encode())
                    elif u.path == "/speak":
                        req = json.loads(body or b"{}")
                        text = (req.get("text") or "").strip()[:2000]
                        lang = req.get("lang") or "auto"
                        if lang == "auto": lang = detect_lang(text)
                        if not text or lang not in voices:
                            return self._send(400, json.dumps({"ok":False,"error":"text/lang"}).encode())
                        buf = io.BytesIO()
                        with wave.open(buf, "wb") as wav:
                            voices[lang].synthesize_wav(text, wav)
                        self._send(200, buf.getvalue(), "audio/wav")
                    else:
                        self._send(404, b'{"ok":false}')
            except Exception as exc:
                self._send(500, json.dumps({"ok":False,"error":str(exc)}).encode())
    HTTPServer(("127.0.0.1", args.port), H).serve_forever()
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description="Zero voice sidecar (local STT/TTS)")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    sp = sub.add_parser("speak")
    sp.add_argument("--text", required=True)
    sp.add_argument("--lang", choices=["auto", "ar", "en"], default="auto")
    sp.add_argument("--out", required=True)
    st = sub.add_parser("transcribe")
    st.add_argument("--in", dest="audio_in", required=True)
    st.add_argument("--lang", choices=["auto", "ar", "en"], default="auto")
    sv = sub.add_parser("serve")
    sv.add_argument("--port", type=int, default=18766)
    args = parser.parse_args(argv)
    try:
        if args.cmd == "status":
            return cmd_status(args)
        if args.cmd == "serve":
            return cmd_serve(args)
        if args.cmd == "speak":
            return cmd_speak(args)
        return cmd_transcribe(args)
    except Exception as exc:  # noqa: BLE001 - JSON error for the caller
        return fail(f"{type(exc).__name__}: {exc}")


if __name__ == "__main__":
    sys.exit(main())
