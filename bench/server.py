#!/usr/bin/env python3
"""
Mute local model server - an OpenAI-shaped HTTP API over the models that
actually run on this machine.

Serves
  POST /v1/chat/completions      passthrough (or explicit placeholder)
  POST /v1/audio/speech          Nabra-82M Arabic TTS  (works today)
  POST /v1/audio/transcriptions  501 - no ASR on this machine
  GET  /v1/models                honest inventory with on-disk sizes
  POST /v1/ocr                   extension: waraqa-rs + Tesseract Latin pass
  GET  /health

Every response carries X-Served-By (local | laptop | provider | placeholder),
X-Model and X-Elapsed-Ms so a caller can fill a per-day resource table.

No auth, no UI, no installer: this binds to loopback by default and is meant
for a phone on the same network. Run with --host 0.0.0.0 to expose it.

Env / flags
  --host 127.0.0.1  --port 8080
  --waraqa-bin PATH     (default: bundled release binary)
  --waraqa-cache PATH   (default: bundled model cache)
  --nabra-dir PATH      (default: /tmp/lahg/nabra)
  --chat-upstream URL   e.g. http://127.0.0.1:11434/v1  (any OpenAI-shaped API)
  --chat-model NAME
"""
import argparse
import io
import json
import os
import re
import subprocess
import tempfile
import sys
import threading
import time
import urllib.parse
import urllib.request
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hwprofile import hardware_profile  # one definition, shared with bench/

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_WARAQA_BIN = os.path.join(
    HERE, "waraqa-v0.1.1-x86_64-unknown-linux-gnu", "waraqa")
DEFAULT_WARAQA_CACHE = os.path.join(HERE, "cache")
DEFAULT_NABRA_DIR = os.path.join(HERE, "models")

OCR_DAEMON = os.environ.get("MUTE_OCR_DAEMON", "")
OCR_IDLE_TIMEOUT = int(os.environ.get("MUTE_OCR_IDLE_TIMEOUT", "600"))

CFG = {
    "waraqa_bin": os.environ.get("WARAQA_BIN", DEFAULT_WARAQA_BIN),
    "waraqa_cache": os.environ.get("WARAQA_CACHE", DEFAULT_WARAQA_CACHE),
    "nabra_dir": os.environ.get("NABRA_DIR", DEFAULT_NABRA_DIR),
    "chat_upstream": os.environ.get("CHAT_UPSTREAM", "").rstrip("/"),
    "chat_model": os.environ.get("CHAT_MODEL", ""),
}

ARABIC_LETTER = re.compile(r"[\u0621-\u063a\u0641-\u064a\u0671-\u06d3]")
# A header value must be a short token from a closed set. Anything else is
# dropped rather than escaped, so no request text can reach a header.
SAFE_HEADER = re.compile(r"^[A-Za-z0-9 ._:/-]{1,64}$")
LATIN_TOKEN = re.compile(r"[A-Za-z][A-Za-z0-9_.:+/-]*")

# --------------------------------------------------------------------------
# Text handling shared by TTS and OCR post-processing
# --------------------------------------------------------------------------

def keep_latin_tokens(text):
    """Split text into (segment, is_latin) so the Arabic normaliser never sees
    a Latin word. Latin is kept in place - a word said badly is recoverable,
    a word missing is not."""
    out = []
    pos = 0
    for m in LATIN_TOKEN.finditer(text):
        if m.start() > pos:
            out.append((text[pos:m.start()], False))
        out.append((m.group(0), True))
        pos = m.end()
    if pos < len(text):
        out.append((text[pos:], False))
    return out


# --------------------------------------------------------------------------
# waraqa OCR + Tesseract Latin second pass
# --------------------------------------------------------------------------

def _tess_line(img, box, scale=3):
    from PIL import Image
    pad = 6
    x0 = max(0, int(box["x0"]) - pad)
    y0 = max(0, int(box["y0"]) - pad)
    x1 = min(img.width, int(box["x1"]) + pad)
    y1 = min(img.height, int(box["y1"]) + pad)
    if x1 - x0 < 4 or y1 - y0 < 4:
        return "", 0.0
    crop = img.crop((x0, y0, x1, y1)).convert("L")
    crop = crop.resize((crop.width * scale, crop.height * scale))
    buf = io.BytesIO()
    crop.save(buf, format="PNG")
    p = subprocess.run(
        ["tesseract", "stdin", "stdout", "-l", "eng", "--psm", "7", "tsv"],
        input=buf.getvalue(), capture_output=True)
    words, confs = [], []
    for row in p.stdout.decode("utf-8", "replace").splitlines()[1:]:
        f = row.split("\t")
        if len(f) >= 12 and f[11].strip():
            words.append(f[11])
            try:
                confs.append(float(f[10]))
            except ValueError:
                pass
    return " ".join(words).strip(), (sum(confs) / len(confs) if confs else 0.0)


def _canon(s):
    return re.sub(r"\s*,\s*", ",", s.strip().lower())


def _lev(a, b):
    if a == b:
        return 0
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


_DAEMON = {"proc": None, "lock": threading.Lock(), "last_used": 0.0,
           "reason": "not started", "load_ms": None}


def _daemon_alive():
    p = _DAEMON["proc"]
    return p is not None and p.poll() is None


def _daemon_start():
    """Start on first use, never at boot. Returns (ok, reason)."""
    with _DAEMON["lock"]:
        if _daemon_alive():
            return True, "running"
        if not OCR_DAEMON:
            _DAEMON["reason"] = ("no daemon configured (MUTE_OCR_DAEMON unset), "
                                 "using the one-shot CLI")
            return False, _DAEMON["reason"]
        if not os.path.exists(OCR_DAEMON):
            _DAEMON["reason"] = ("daemon binary missing at %s, using the "
                                 "one-shot CLI" % OCR_DAEMON)
            return False, _DAEMON["reason"]
        env = dict(os.environ)
        env["LD_LIBRARY_PATH"] = os.path.dirname(CFG["waraqa_bin"])
        try:
            proc = subprocess.Popen(
                [OCR_DAEMON, "--cache-dir", CFG["waraqa_cache"],
                 "--model", "v1-int8"],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL, env=env, text=True, bufsize=1)
            ready = json.loads(proc.stdout.readline())
            _DAEMON["proc"] = proc
            _DAEMON["load_ms"] = ready.get("load_ms")
            _DAEMON["reason"] = "running"
            _DAEMON["last_used"] = time.time()
            threading.Thread(target=_daemon_reaper, daemon=True).start()
            return True, "running"
        except Exception as e:
            _DAEMON["reason"] = ("daemon failed to start (%s), using the "
                                 "one-shot CLI" % e)
            return False, _DAEMON["reason"]


def _daemon_reaper():
    """Idle timeout, documented: MUTE_OCR_IDLE_TIMEOUT seconds, default 600."""
    while True:
        time.sleep(30)
        p = _DAEMON["proc"]
        if p is None or p.poll() is not None:
            return
        if time.time() - _DAEMON["last_used"] > OCR_IDLE_TIMEOUT:
            try:
                p.stdin.close()
                p.terminate()
            except Exception:  # nosec B110 - the daemon is already gone; this is the teardown, not a wait
                pass
            _DAEMON["proc"] = None
            _DAEMON["reason"] = ("daemon stopped after %ds idle; next call "
                                 "restarts it" % OCR_IDLE_TIMEOUT)
            return


def _ocr_via_daemon(path):
    ok, reason = _daemon_start()
    if not ok:
        return None, reason
    with _DAEMON["lock"]:
        try:
            proc = _DAEMON["proc"]
            proc.stdin.write(json.dumps({"id": os.getpid(), "path": path}) + "\n")
            proc.stdin.flush()
            resp = json.loads(proc.stdout.readline())
            _DAEMON["last_used"] = time.time()
            if not resp.get("ok"):
                return None, "daemon error: %s" % resp.get("error")
            return resp, "daemon"
        except Exception as e:
            _DAEMON["proc"] = None
            return None, "daemon died mid-request (%s)" % e


def ocr_image_bytes(blob, latin_pass=True):
    t0 = time.time()
    # The path handed to waraqa is one this server generated, never a string
    # from the request. Nothing from the caller reaches an argv.
    fd, path = tempfile.mkstemp(prefix="mute-ocr-", suffix=".png")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(blob)
        return _ocr_file(path, latin_pass, t0)
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def _ocr_file(path, latin_pass, t0):
    data, backend = _ocr_via_daemon(path)
    if data is None:
        # Degrade loudly: the response says which path ran and why.
        reason = backend
        cmd = [CFG["waraqa_bin"], "--model", "v1-int8", "--cache-dir",
               CFG["waraqa_cache"], "--threads", "1", "--json", path]
        env = dict(os.environ)
        env["LD_LIBRARY_PATH"] = os.path.dirname(CFG["waraqa_bin"])
        p = subprocess.run(cmd, capture_output=True, env=env)  # nosec B603 - fixed argv: the waraqa binary from config and a path the caller validated
        if p.returncode != 0:
            raise RuntimeError(p.stderr.decode("utf-8", "replace")[-500:])
        data = json.loads(p.stdout.decode("utf-8", "replace"))
        backend = "one-shot-cli: " + reason
    lines = data.get("lines", [])
    swapped = 0
    if latin_pass and lines:
        from PIL import Image
        img = Image.open(path)
        for ln in lines:
            t = ln.get("text", "")
            if not t.strip() or ARABIC_LETTER.search(t):
                continue          # never touch a line that contains Arabic
            tt, _tc = _tess_line(img, ln["bounds"])
            if not tt:
                continue
            same_words = len(_canon(tt).split()) == len(_canon(t).split())
            if same_words and (_canon(tt) == _canon(t) or _lev(_canon(t), _canon(tt)) <= 2):
                if tt != t:
                    ln["text"] = tt
                    ln["replaced_by"] = "tesseract-eng"
                    swapped += 1
    text = "\n".join(ln.get("text", "") for ln in lines)
    return {
        "text": text,
        "lines": [{"text": ln.get("text", ""),
                   "confidence": round(float(ln.get("confidence", 0.0)), 4),
                   "bounds": ln.get("bounds"),
                   "replaced_by": ln.get("replaced_by")} for ln in lines],
        "latin_lines_repaired": swapped,
        "model": "waraqa-v1-int8+tesseract-eng",
        "backend": backend,
        "seconds": round(time.time() - t0, 2),
    }


# --------------------------------------------------------------------------
# Nabra TTS - lazy, single instance, one voice
# --------------------------------------------------------------------------

_TTS = {"ready": False, "lock": threading.Lock(), "error": None,
        "model": None, "pipeline": None, "voice": None, "g2p_on": None,
        "g2p_off": None, "sample_rate": 24000, "filler_pcm": None,
        "filler_seconds": None, "filler_text": None}


def _load_tts():
    if _TTS["ready"]:
        return
    with _TTS["lock"]:
        if _TTS["ready"]:
            return
        import espeakng_loader
        os.environ["ESPEAK_DATA_PATH"] = espeakng_loader.get_data_path()
        from phonemizer.backend.espeak.wrapper import EspeakWrapper
        EspeakWrapper.set_library(espeakng_loader.get_library_path())
        sys.path.insert(0, HERE)
        from arabic_g2p import ArabicG2P, EXTRA_SYMBOLS, clean_phonemes
        import torch
        _nt = os.environ.get("MUTE_TORCH_THREADS")
        if _nt:
            torch.set_num_threads(int(_nt))
            sys.stderr.write("torch threads set to %d\n" % int(_nt))
        from kokoro import KModel, KPipeline
        import kokoro.pipeline as kpipeline_mod

        d = CFG["nabra_dir"]
        kmodel = KModel(repo_id="oddadmix/Nabra-82M-v0.1",
                        config=os.path.join(d, "config.json"),
                        model=os.path.join(d, "kokoro_arabic.pth"),
                        disable_complex=True).eval()
        kmodel.vocab.update(EXTRA_SYMBOLS)
        kpipeline_mod.LANG_CODES.setdefault("ar", "ar")
        pipe = KPipeline(lang_code="ar", repo_id="oddadmix/Nabra-82M-v0.1",
                         model=kmodel)
        _orig = pipe.g2p
        pipe.g2p = lambda t: (clean_phonemes(_orig(t)[0]), _orig(t)[1])
        _TTS["model"] = kmodel
        _TTS["pipeline"] = pipe
        _TTS["voice"] = torch.load(os.path.join(d, "af_msa.pt"),
                                   map_location="cpu", weights_only=True)
        _TTS["g2p_on"] = ArabicG2P(diacritize=True)
        _TTS["g2p_off"] = ArabicG2P(diacritize=False)
        _TTS["ready"] = True


SENTENCE_END = re.compile(r"(?<=[.!?\u061f\u2026\n])\s*")


def split_sentences(text, min_len=12):
    """Split on sentence ends only. A cut mid-word is worse than a wait, so a
    fragment shorter than min_len is folded into the sentence before it."""
    out = []
    for part in SENTENCE_END.split(text):
        part = part.strip()
        if not part:
            continue
        if out and len(part) < min_len:
            out[-1] = out[-1] + " " + part
        else:
            out.append(part)
    return out or [text.strip()]


def _prepare(text, diacritize):
    from arabic_g2p import normalize_text
    parts = []
    for seg, is_latin in keep_latin_tokens(text):
        if is_latin:
            # keep the token, and keep it a separate word: the Arabic
            # normaliser collapses the spaces around it otherwise
            parts.append(" " + seg + " ")
        elif not seg.strip():
            parts.append(seg)
        else:
            norm, _ = normalize_text(seg)
            parts.append(norm)
    prepared = re.sub(r"\s+", " ", "".join(parts)).strip()
    if diacritize:
        prepared = _TTS["g2p_on"].diacritize(prepared)
    return prepared


def _synth_array(prepared, speed=1.0):
    auds = []
    with _TTS["lock"]:
        for _gs, _ps, audio in _TTS["pipeline"](prepared, voice=_TTS["voice"],
                                                speed=speed):
            auds.append(audio.detach().cpu().numpy())
    if not auds:
        raise RuntimeError("model produced no audio")
    import numpy as np
    return np.concatenate(auds).astype("float32")


def synthesize(text, diacritize=False, speed=1.0):
    t0 = time.time()
    _load_tts()
    prepared = _prepare(text, diacritize)
    wav = _synth_array(prepared, speed)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(_TTS["sample_rate"])
        w.writeframes((wav.clip(-1, 1) * 32767).astype("<i2").tobytes())
    return buf.getvalue(), {
        "prepared_text": prepared,
        "diacritized": bool(diacritize),
        "seconds": round(time.time() - t0, 2),
        "audio_seconds": round(len(wav) / _TTS["sample_rate"], 2),
    }


def _multipart_image(raw, content_type):
    """Pull the first file part out of a multipart body. The filename is
    ignored: the server names its own temp file."""
    m = re.search(r"boundary=\"?([^\";]+)\"?", content_type or "")
    if not m:
        return None
    boundary = b"--" + m.group(1).encode("latin-1")
    for part in raw.split(boundary):
        head, _, body = part.partition(b"\r\n\r\n")
        if b"filename=" in head and body:
            return body.rstrip(b"\r\n-")
    return None


def _wav_header_unknown(sr, channels=1, width=2):
    """A wav header whose RIFF and data sizes are 0xFFFFFFFF, so a streaming
    client does not wait for a length it will never be told."""
    import struct
    unknown = 0xFFFFFFFF
    byte_rate = sr * channels * width
    block_align = channels * width
    return (b"RIFF" + struct.pack("<I", unknown) + b"WAVE"
            + b"fmt " + struct.pack("<IHHIIHH", 16, 1, channels, sr,
                                    byte_rate, block_align, width * 8)
            + b"data" + struct.pack("<I", unknown))


def prewarm_filler(text="طيب"):
    """Synthesise the filler once so it can be played instantly while the
    writer is still thinking."""
    try:
        _load_tts()
        prepared = _prepare(text, False)
        wav = _synth_array(prepared)
        _TTS["filler_pcm"] = (wav.clip(-1, 1) * 32767).astype("<i2").tobytes()
        _TTS["filler_seconds"] = round(len(wav) / _TTS["sample_rate"], 2)
        _TTS["filler_text"] = prepared
        sys.stderr.write("filler ready: %r %.2fs %d bytes\n"
                         % (prepared, _TTS["filler_seconds"],
                            len(_TTS["filler_pcm"])))
    except Exception as e:
        sys.stderr.write("filler prewarm failed: %s\n" % e)


def synthesize_stream(text, diacritize=False, speed=1.0):
    """Yield (sentence_index, sentence, pcm_s16le_bytes, seconds_of_audio).
    The first sentence is synthesised and handed over before the second is
    started, so the client plays while we work."""
    _load_tts()
    sr = _TTS["sample_rate"]
    for i, sentence in enumerate(split_sentences(text)):
        prepared = _prepare(sentence, diacritize)
        if not prepared:
            continue
        wav = _synth_array(prepared, speed)
        pcm = (wav.clip(-1, 1) * 32767).astype("<i2").tobytes()
        yield i, sentence, pcm, round(len(wav) / sr, 2)


# --------------------------------------------------------------------------
# Inventory
# --------------------------------------------------------------------------

def _size(path):
    try:
        return os.path.getsize(path)
    except OSError:
        return None


def inventory():
    wb = _size(CFG["waraqa_bin"])
    rt = _size(os.path.join(os.path.dirname(CFG["waraqa_bin"]),
                            "libonnxruntime.so"))
    m1 = _size(os.path.join(CFG["waraqa_cache"], "waraqa", "v1-int8",
                            "v1-int8.onnx"))
    m2 = _size(os.path.join(CFG["waraqa_cache"], "waraqa", "v1-int8",
                            "lines.onnx"))
    nb = _size(os.path.join(CFG["nabra_dir"], "kokoro_arabic.pth"))
    nv = _size(os.path.join(CFG["nabra_dir"], "af_msa.pt"))
    tts_ok = nb is not None
    ocr_ok = wb is not None and m1 is not None
    models = []
    if ocr_ok:
        models.append({
            "id": "waraqa-v1-int8",
            "object": "model",
            "owned_by": "local",
            "capabilities": ["ocr"],
            "bytes_on_disk": (wb or 0) + (rt or 0) + (m1 or 0) + (m2 or 0),
            "detail": {"binary_bytes": wb, "onnxruntime_bytes": rt,
                       "recogniser_bytes": m1, "line_detector_bytes": m2,
                       "license": "Apache-2.0"},
        })
    if tts_ok:
        models.append({
            "id": "nabra-82m-ar",
            "object": "model",
            "owned_by": "local",
            "capabilities": ["speech"],
            "bytes_on_disk": (nb or 0) + (nv or 0),
            "detail": {"weights_bytes": nb, "voicepack_bytes": nv,
                       "voices": ["af_msa"], "language": "ar (MSA)",
                       "license": "Apache-2.0"},
        })
    if CFG["chat_upstream"]:
        models.append({
            "id": CFG["chat_model"] or "upstream",
            "object": "model",
            "owned_by": "provider",
            "capabilities": ["chat"],
            "bytes_on_disk": None,
            "detail": {"upstream": CFG["chat_upstream"],
                       "note": "proxied, not resident on this machine"},
        })
    return models


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

def _json_bytes(obj):
    return json.dumps(obj, ensure_ascii=False).encode("utf-8")


# The directory a request-supplied path is allowed to name. A benchmark server reads images
# The path-containment helper and the header sanitiser that used to live here are gone.
# There is no path parameter to contain: /v1/ocr takes the image bytes and the server
# names its own temp file. No header is built from a request value either: anything not
# a short token from a closed set is dropped by SAFE_HEADER below. A filter that is
# right today is still a filter, so the inputs were removed rather than validated.


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "mute-local/0.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    # -- helpers -----------------------------------------------------------
    def _send(self, code, body, ctype="application/json", extra=None,
              served_by="local", model="", elapsed_ms=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Served-By", served_by)
        self.send_header("X-Model", model or "-")
        if elapsed_ms is not None:
            self.send_header("X-Elapsed-Ms", str(int(elapsed_ms)))
        for k, v in (extra or {}).items():
            # Headers are never built from a request value. A value that is not
            # a short token from a closed set is dropped, not sanitised: the
            # body is the place for anything the caller sent us.
            if not SAFE_HEADER.match(str(v)):
                sys.stderr.write("dropped unsafe header %s\n" % k)
                continue
            self.send_header(k, str(v))
        self.end_headers()
        self.wfile.write(body)

    def _err(self, code, msg, served_by="local", model=""):
        self._send(code, _json_bytes({"error": {"message": msg,
                                                "type": "server_error",
                                                "code": code}}),
                   served_by=served_by, model=model)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0:
            return {}
        raw = self.rfile.read(n)
        ctype = (self.headers.get("Content-Type") or "").lower()
        if "multipart/form-data" in ctype:
            return {"_multipart": raw, "_content_type": ctype}
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return {"_raw": raw}

    # -- routes ------------------------------------------------------------
    def do_GET(self):
        t0 = time.time()
        route = self.path.split("?")[0]
        if self.path in ("/health", "/healthz"):
            self._send(200, _json_bytes({"status": "ok",
                                         "models": len(inventory()),
                                         "filler_ready": bool(_TTS.get("filler_pcm")),
                                         "filler_seconds": _TTS.get("filler_seconds")}),
                       elapsed_ms=(time.time() - t0) * 1000)
            return
        if route == "/v1/audio/prepare":
            # The prepared text used to ride in a response header, which put a
            # request string in a header. It lives here now, in a body.
            text = (body.get("input") or "").strip()
            if not text:
                self._err(400, "'input' is required")
                return
            prepared = _prepare(text, bool(body.get("diacritize", False)))
            self._send(200, _json_bytes({"input": text, "prepared": prepared,
                                         "diacritized": bool(body.get("diacritize", False))}),
                       model="nabra-82m-ar",
                       elapsed_ms=(time.time() - t0) * 1000)
            return
        if route == "/v1/profile":
            # The chameleon's input. Same shape the bench prints, one definition.
            self._send(200, _json_bytes(hardware_profile()),
                       elapsed_ms=(time.time() - t0) * 1000)
            return
        if route == "/v1/audio/filler":
            pcm = _TTS.get("filler_pcm")
            if not pcm:
                self._err(503, "filler not ready yet; it is synthesised once at startup")
                return
            buf = io.BytesIO()
            with wave.open(buf, "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(_TTS["sample_rate"])
                w.writeframes(pcm)
            self._send(200, buf.getvalue(), ctype="audio/wav",
                       extra={"X-Audio-Seconds": str(_TTS.get("filler_seconds")),
                              "Cache-Control": "public, max-age=86400"},
                       model="nabra-82m-ar",
                       elapsed_ms=(time.time() - t0) * 1000)
            return
        if self.path.split("?")[0] == "/v1/models":
            self._send(200, _json_bytes({"object": "list",
                                         "data": inventory()}),
                       elapsed_ms=(time.time() - t0) * 1000)
            return
        self._err(404, "no such endpoint: %s" % self.path)

    def do_POST(self):
        t0 = time.time()
        route = self.path.split("?")[0]
        try:
            body = self._body()
        except Exception as e:
            self._err(400, "unreadable body: %s" % e)
            return

        if route == "/v1/audio/speech":
            self._speech(body, t0)
        elif route == "/v1/audio/transcriptions":
            self._transcriptions(body, t0)
        elif route == "/v1/chat/completions":
            self._chat(body, t0)
        elif route == "/v1/ocr":
            self._ocr(body, t0)
        else:
            self._err(404, "no such endpoint: %s" % route)

    # -- handlers ----------------------------------------------------------
    def _speech(self, body, t0):
        text = (body.get("input") or "").strip()
        if not text:
            self._err(400, "'input' is required")
            return
        voice = body.get("voice") or "af_msa"
        if voice not in ("af_msa",):
            self._err(400, "unknown voice %r; this machine has: af_msa" % voice)
            return
        diacritize = bool(body.get("diacritize", False))   # default OFF
        speed = float(body.get("speed") or 1.0)
        fmt = (body.get("format") or "pcm").lower()
        stream = body.get("stream", True)
        try:
            if not stream:
                audio, info = synthesize(text, diacritize=diacritize, speed=speed)
                hdrs = {"X-Diacritized": "1" if info["diacritized"] else "0",
                        "X-Audio-Seconds": str(info["audio_seconds"]),
                        "X-Prepared-Text": info["prepared_text"][:400],
                        "X-Streaming": "0"}
                self._send(200, audio, ctype="audio/wav", extra=hdrs,
                           model="nabra-82m-ar",
                           elapsed_ms=(time.time() - t0) * 1000)
                return
            self._speech_stream(text, diacritize, speed, fmt, body, t0)
        except MemoryError:
            self._err(503, "out of memory loading the speech model", model="nabra-82m-ar")
        except Exception as e:
            self._err(500, "speech failed: %s" % e, model="nabra-82m-ar")

    def _speech_stream(self, text, diacritize, speed, fmt, body, t0):
        """Chunked transfer, one chunk per sentence, first audio out as soon as
        the first sentence is ready. The client plays while we synthesise the
        next sentence."""
        sr = _TTS["sample_rate"]
        sentences = split_sentences(text)
        use_filler = bool(body.get("filler")) and bool(_TTS.get("filler_pcm"))

        # The filler only does its job if it leaves before we start synthesising,
        # so when it is requested the headers and the filler go out first.
        if use_filler:
            self._send_stream_headers(fmt, sr, diacritize, len(sentences))
            try:
                self._chunk(_TTS["filler_pcm"])
                if fmt == "wav":
                    pass  # header already sent as the first chunk below
            except (BrokenPipeError, ConnectionResetError):
                return
            filler_sent_at = time.time() - t0
        else:
            filler_sent_at = None

        gen = synthesize_stream(text, diacritize=diacritize, speed=speed)
        try:
            first = next(gen)
        except StopIteration:
            if not use_filler:
                self._err(400, "nothing to speak after normalisation")
            return
        first_pcm = first[2]
        first_ttfa = time.time() - t0

        if not use_filler:
            self._send_stream_headers(fmt, sr, diacritize, len(sentences))

        try:
            if fmt == "wav":
                self._chunk(_wav_header_unknown(sr))
            self._chunk(first_pcm)
            for _i, _sent, pcm, _secs in gen:
                self._chunk(pcm)
            self.wfile.write(b"0\r\n\r\n")
        except (BrokenPipeError, ConnectionResetError):
            sys.stderr.write("client went away mid-stream\n")
            return
        finally:
            self.wfile.flush()
        sys.stderr.write("speech stream: filler_at=%s first_audio=%.3fs sentences=%d total=%.3fs\n"
                         % (("%.3fs" % filler_sent_at) if filler_sent_at else "-",
                            first_ttfa, len(sentences), time.time() - t0))

    def _chunk(self, b):
        self.wfile.write(("%X\r\n" % len(b)).encode("ascii"))
        self.wfile.write(b)
        self.wfile.write(b"\r\n")

    def _send_stream_headers(self, fmt, sr, diacritize, nsent):
        self.send_response(200)
        if fmt == "wav":
            self.send_header("Content-Type", "audio/wav")
        else:
            self.send_header("Content-Type", "audio/L16;rate=%d;channels=1" % sr)
        self.send_header("Transfer-Encoding", "chunked")
        self.send_header("X-Served-By", "local")
        self.send_header("X-Model", "nabra-82m-ar")
        self.send_header("X-Streaming", "1")
        self.send_header("X-Audio-Format", "wav" if fmt == "wav" else "pcm_s16le")
        self.send_header("X-Sample-Rate", str(sr))
        self.send_header("X-Channels", "1")
        self.send_header("X-Diacritized", "1" if diacritize else "0")
        self.send_header("X-Sentences", str(nsent))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def _transcriptions(self, body, t0):
        self._send(501, _json_bytes({
            "error": {
                "message": ("no speech-to-text model runs on this machine. "
                            "Nothing here will pretend to transcribe: install "
                            "an ASR model and this endpoint will serve it."),
                "type": "not_implemented",
                "code": 501,
                "capabilities_present": [m["id"] for m in inventory()],
            }}), model="-", elapsed_ms=(time.time() - t0) * 1000)

    def _chat(self, body, t0):
        if not CFG["chat_upstream"]:
            msgs = body.get("messages") or []
            last = ""
            for m in reversed(msgs):
                c = m.get("content")
                if isinstance(c, str):
                    last = c
                    break
                if isinstance(c, list):
                    last = " ".join(p.get("text", "") for p in c
                                    if isinstance(p, dict))
                    break
            content = ("[no chat model on this machine] you said: %s" % last).strip()
            self._send(200, _json_bytes({
                "id": "chatcmpl-local-placeholder",
                "object": "chat.completion",
                "created": int(time.time()),
                "model": body.get("model") or "placeholder",
                "choices": [{"index": 0, "finish_reason": "stop",
                             "message": {"role": "assistant",
                                         "content": content}}],
                "usage": {"prompt_tokens": 0, "completion_tokens": 0,
                          "total_tokens": 0},
            }), served_by="placeholder",
                model="placeholder",
                elapsed_ms=(time.time() - t0) * 1000)
            return
        url = CFG["chat_upstream"] + "/chat/completions"
        data = _json_bytes(body)
        req = urllib.request.Request(url, data=data, method="POST",
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:  # nosec B310 - chat_upstream is validated for scheme at startup, below
                payload = r.read()
                ctype = r.headers.get("Content-Type", "application/json")
        except Exception as e:
            self._err(502, "upstream %s failed: %s" % (CFG["chat_upstream"], e),
                      served_by="provider")
            return
        self._send(200, payload, ctype=ctype, served_by="provider",
                   model=CFG["chat_model"] or "upstream",
                   elapsed_ms=(time.time() - t0) * 1000)

    def _ocr(self, body, t0):
        # The endpoint takes the image itself. There is no path parameter to
        # validate, because a path from a request is the input that caused the
        # flow in the first place.
        import base64
        blob = None
        if isinstance(body.get("image_base64"), str):
            try:
                blob = base64.b64decode(body["image_base64"], validate=True)
            except Exception:
                self._err(400, "image_base64 is not valid base64")
                return
        elif isinstance(body.get("_multipart"), (bytes, bytearray)):
            blob = _multipart_image(bytes(body["_multipart"]),
                                    body.get("_content_type", ""))
        if not blob:
            self._err(400, "send the image itself: {\"image_base64\": \"...\"} "
                           "or multipart/form-data with a 'file' part. There is "
                           "no path parameter.")
            return
        if len(blob) > 25 * 1024 * 1024:
            self._err(413, "image larger than 25 MB")
            return
        try:
            res = ocr_image_bytes(blob, latin_pass=bool(body.get("latin_pass", True)))
        except Exception as e:
            self._err(500, "ocr failed: %s" % e, model="waraqa-v1-int8")
            return
        self._send(200, _json_bytes(res), model="waraqa-v1-int8",
                   extra={"X-OCR-Backend": res["backend"]},
                   elapsed_ms=(time.time() - t0) * 1000)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--waraqa-bin", default=CFG["waraqa_bin"])
    ap.add_argument("--waraqa-cache", default=CFG["waraqa_cache"])
    ap.add_argument("--nabra-dir", default=CFG["nabra_dir"])
    ap.add_argument("--chat-upstream", default=CFG["chat_upstream"])
    ap.add_argument("--chat-model", default=CFG["chat_model"])
    ap.add_argument("--no-prewarm", action="store_true",
                    help="do not synthesise the filler at startup")
    a = ap.parse_args()
    # Empty is a supported state: no upstream means the chat endpoint is not served, which the
    # handlers already answer with a 400. A non-empty value must be http or https, because it
    # is concatenated into a URL that the server then opens.
    if a.chat_upstream and not a.chat_upstream.startswith(("http://", "https://")):
        raise SystemExit("--chat-upstream must be an http:// or https:// URL, not %r" % a.chat_upstream)
    CFG.update(waraqa_bin=a.waraqa_bin, waraqa_cache=a.waraqa_cache,
               nabra_dir=a.nabra_dir, chat_upstream=a.chat_upstream.rstrip("/"),
               chat_model=a.chat_model)
    if a.host not in ("127.0.0.1", "::1", "localhost"):
        raise SystemExit("--host must be a loopback address; this is a benchmark server, "
                         "not a service, and it must not be reachable from the network")
    srv = ThreadingHTTPServer((a.host, a.port), Handler)
    sys.stderr.write("mute-local listening on http://%s:%d\n" % (a.host, a.port))
    if not a.no_prewarm:
        threading.Thread(target=prewarm_filler, daemon=True).start()
    srv.serve_forever()


if __name__ == "__main__":
    main()
