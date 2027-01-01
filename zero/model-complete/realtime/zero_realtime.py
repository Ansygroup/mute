#!/usr/bin/env python3
"""Zero real-time pipeline prototype. Original, stdlib only, synthetic stand-ins.

Input arrives in chunks: text tokens, audio-frame stand-ins (energy + partial
transcript), screen-change events (cell grid), file-format events (header
bytes). An instant ack is emitted before any decision or answer. The Blood
core (~/workspace/zero-blood-core) routes each meaningful chunk; partial
results stream token by token; a user interrupt cancels/redirects mid-stream;
screen events re-decide only on meaningful change. No real mic/camera/screen.
"""
import io
import json
import os
import sys
import threading
import time
import zipfile

sys.path.insert(0, os.path.expanduser("~/workspace/zero-blood-core"))
import zero_blood_shell as shell  # noqa: E402

MEANINGFUL_SCREEN_RATIO = 0.02  # >2% cells changed = meaningful
ACK_TEXT = {"en": "On it.", "ar": "تمام، شغال."}


# ---------- format intake by magic bytes ----------
def detect_format(data: bytes, name: str = "") -> str:
    if data.startswith(b"%PDF-"):
        return "pdf"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data.startswith(b"ID3") or data[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"):
        return "mp3"
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return "wav"
    if data[4:8] == b"ftyp":
        return "mp4"
    if data.startswith(b"PK\x03\x04"):
        try:
            names = zipfile.ZipFile(io.BytesIO(data)).namelist()
        except Exception:
            names = []
        if any(n.startswith("word/") for n in names):
            return "docx"
        if any(n.startswith("xl/") for n in names):
            return "xlsx"
        if any(n.startswith("ppt/") for n in names):
            return "pptx"
        return "zip"
    text = data[:4096].decode("utf-8", "ignore").strip()
    if text.startswith(("{", "[")):
        try:
            json.loads(text)
            return "json"
        except Exception:
            pass
    lines = [l for l in text.splitlines() if l.strip()]
    if len(lines) >= 2 and all(l.count(",") >= 1 for l in lines[:5]) \
            and len({l.count(",") for l in lines[:5]}) == 1:
        return "csv"
    code_marks = ("def ", "fn ", "function ", "import ", "class ", "#include",
                  "const ", "let ", "var ", "public ", "package ")
    if any(m in text for m in code_marks) or name.rsplit(".", 1)[-1] in (
            "py", "rs", "js", "ts", "go", "c", "cpp", "java", "swift", "kt"):
        return "code"
    return "txt"


OUTPUT_WORDS = {
    "pdf": ("pdf",), "docx": ("word", "docx"), "xlsx": ("excel", "xlsx", "spreadsheet"),
    "pptx": ("powerpoint", "pptx", "slides"), "csv": ("csv",), "json": ("json",),
    "png": ("png", "image", "picture", "صوره"), "jpg": ("jpg", "jpeg"),
    "mp3": ("mp3", "voice", "audio", "صوت"), "mp4": ("mp4", "video", "فيديو"),
    "zip": ("zip",), "code": ("code", "كود"), "txt": ("text", "txt"),
}


def select_output(text: str, default: str = "txt") -> str:
    t = shell.normalize(text)
    for fmt, words in OUTPUT_WORDS.items():
        if any(shell.normalize(w) in t for w in words):
            return fmt
    return default


# ---------- streaming pipeline ----------
class ZeroRealtime:
    """One live session. submit() acks instantly; work streams on a thread."""

    def __init__(self, use_blood: bool = True):
        self.use_blood = use_blood
        self.out = []               # (t_perf, kind, payload)
        self.lock = threading.Lock()
        self.cancel = threading.Event()
        self.worker = None
        self.seq = 0
        self.screen_cells = None
        self.stats = {"acks": 0, "decisions": 0, "partials": 0,
                      "screen_ignored": 0, "screen_redecided": 0,
                      "interrupts": 0, "cancelled_streams": 0}
        self.decision_ms = []

    def _emit(self, kind, payload):
        with self.lock:
            self.out.append((time.perf_counter(), kind, payload))

    def decide(self, text):
        self.seq += 1
        req = {"v": 1, "id": f"rt{self.seq}", "text": text[:4000],
               "device": "laptop"}
        t0 = time.perf_counter()
        if self.use_blood:
            d = shell.decide(req)
        else:
            d = shell.safety_veto(shell.fallback_decide(
                shell.validate_request(req)), req)
        self.decision_ms.append((time.perf_counter() - t0) * 1000)
        self.stats["decisions"] += 1
        return d

    def submit_text(self, text, stream_tokens=24, token_delay=0.002):
        """Instant ack first, then decision, then streamed partials."""
        t_in = time.perf_counter()
        lang = "ar" if any("\u0600" <= c <= "\u06ff" for c in text) else "en"
        self._emit("ack", {"text": ACK_TEXT[lang], "t_in": t_in})
        self.stats["acks"] += 1
        self.cancel.clear()
        self.worker = threading.Thread(
            target=self._work, args=(text, stream_tokens, token_delay),
            daemon=True)
        self.worker.start()
        return t_in

    def _work(self, text, stream_tokens, token_delay):
        d = self.decide(text)
        self._emit("decision", d)
        if d["action"] in ("block", "ask_confirm"):
            self._emit("final", {"action": d["action"], "derivative": d["derivative"]})
            return
        words = (f"[{d['derivative']}] working on: {text} ").split()
        for i in range(stream_tokens):
            if self.cancel.is_set():
                self.stats["cancelled_streams"] += 1
                self._emit("cancelled", {"at_token": i})
                return
            self._emit("partial", {"token": words[i % len(words)], "i": i})
            self.stats["partials"] += 1
            time.sleep(token_delay)
        self._emit("final", {"action": d["action"], "derivative": d["derivative"],
                             "output_format": select_output(text)})

    def interrupt(self, new_text=None):
        """User barges in: cancel current stream, optionally redirect."""
        t0 = time.perf_counter()
        self.stats["interrupts"] += 1
        self.cancel.set()
        if self.worker:
            self.worker.join(timeout=2)
        latency = (time.perf_counter() - t0) * 1000
        self._emit("interrupted", {"latency_ms": latency})
        if new_text:
            self.submit_text(new_text)
        return latency

    def submit_audio_frame(self, energy, partial_transcript):
        """Stand-in mic frame: voice activity + partial transcript chunk."""
        if energy < 0.05:
            return None  # silence, no ack, no decision
        return self.submit_text(partial_transcript)

    def submit_screen(self, cells):
        """Live screen stand-in: re-decide only on meaningful change."""
        if self.screen_cells is None:
            self.screen_cells = list(cells)
            self._emit("screen", {"change_ratio": 1.0, "meaningful": True})
            self.stats["screen_redecided"] += 1
            return True
        changed = sum(1 for a, b in zip(self.screen_cells, cells) if a != b)
        ratio = changed / max(1, len(cells))
        meaningful = ratio > MEANINGFUL_SCREEN_RATIO
        self.screen_cells = list(cells)
        self._emit("screen", {"change_ratio": round(ratio, 4),
                              "meaningful": meaningful})
        if meaningful:
            self.stats["screen_redecided"] += 1
            self.decide("screen changed, check what is new")
        else:
            self.stats["screen_ignored"] += 1
        return meaningful

    def submit_file(self, data: bytes, name: str = ""):
        t_in = time.perf_counter()
        fmt = detect_format(data, name)
        self._emit("ack", {"text": ACK_TEXT["en"], "t_in": t_in})
        self.stats["acks"] += 1
        self._emit("file", {"format": fmt, "name": name, "bytes": len(data)})
        return fmt

    def wait_idle(self, timeout=5):
        if self.worker:
            self.worker.join(timeout=timeout)
