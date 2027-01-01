"""Original synthetic format detection for the Zero media adapter contract.

Detection is header/parse based only. It never decodes media, never runs
OCR/speech, and never claims content understanding. All inputs in tests
and measurements are synthetic byte strings built in-process.
"""
from __future__ import annotations

import csv
import io
import json
import re
import zipfile
from dataclasses import dataclass

FORMATS: tuple[str, ...] = (
    "txt", "json", "csv", "pdf", "zip", "docx", "xlsx", "pptx",
    "png", "jpg", "mp3", "wav", "ogg", "mp4", "code",
)

MEDIA_KIND: dict[str, str] = {
    "txt": "text", "json": "structured", "csv": "structured",
    "pdf": "document", "zip": "archive", "docx": "document",
    "xlsx": "spreadsheet", "pptx": "presentation", "png": "image",
    "jpg": "image", "mp3": "audio", "wav": "audio", "ogg": "audio",
    "mp4": "video", "code": "code",
}

EXT_TO_FORMAT: dict[str, str] = {
    "txt": "txt", "md": "txt", "log": "txt",
    "json": "json", "csv": "csv", "pdf": "pdf", "zip": "zip",
    "docx": "docx", "xlsx": "xlsx", "pptx": "pptx",
    "png": "png", "jpg": "jpg", "jpeg": "jpg",
    "mp3": "mp3", "wav": "wav", "ogg": "ogg", "mp4": "mp4",
    "py": "code", "js": "code", "ts": "code", "tsx": "code",
    "jsx": "code", "rs": "code", "go": "code", "java": "code",
    "c": "code", "h": "code", "cpp": "code", "hpp": "code",
    "cs": "code", "rb": "code", "php": "code", "swift": "code",
    "kt": "code", "html": "code", "css": "code", "sh": "code",
    "sql": "code",
}

_CODE_HINT = re.compile(
    r"^\s*(def |class |function |import |from \S+ import|#include|"
    r"package |public |fn |func |const |let |var |<\?php|<!doctype html)",
    re.IGNORECASE | re.MULTILINE,
)


@dataclass(frozen=True)
class Detection:
    format: str            # one of FORMATS, or "unknown"
    media_kind: str        # MEDIA_KIND value, or "unknown"
    confidence: float      # 0.0..1.0, header strength, not content truth
    evidence: str          # short machine-readable reason
    size_bytes: int


def _det(fmt: str, conf: float, evidence: str, size: int) -> Detection:
    return Detection(fmt, MEDIA_KIND.get(fmt, "unknown"), conf, evidence, size)


def _zip_family(data: bytes, size: int) -> Detection:
    """docx/xlsx/pptx are zip containers; distinguish by member names."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            names = set(zf.namelist())
    except (zipfile.BadZipFile, OSError, RuntimeError):
        return _det("zip", 0.70, "zip_magic_unreadable_members", size)
    if "word/document.xml" in names:
        return _det("docx", 0.98, "zip_member_word_document", size)
    if "xl/workbook.xml" in names:
        return _det("xlsx", 0.98, "zip_member_xl_workbook", size)
    if "ppt/presentation.xml" in names:
        return _det("pptx", 0.98, "zip_member_ppt_presentation", size)
    return _det("zip", 0.95, "zip_magic", size)


def _text_family(text: str, hint: str | None, size: int) -> Detection:
    stripped = text.strip()
    if not stripped:
        return _det("txt", 0.60, "empty_text", size)
    if stripped[0] in "{[":
        try:
            json.loads(stripped)
            return _det("json", 0.97, "json_parse_ok", size)
        except (ValueError, RecursionError):
            pass
    if hint == "code" or _CODE_HINT.search(text):
        # A code extension alone is weaker than a code-shaped body.
        conf = 0.92 if _CODE_HINT.search(text) else 0.75
        return _det("code", conf, "code_hint_or_shape", size)
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if len(lines) >= 2 and "," in lines[0]:
        try:
            rows = list(csv.reader(io.StringIO(text)))
            widths = {len(r) for r in rows if r}
            if len(rows) >= 2 and len(widths) == 1 and widths.pop() >= 2:
                return _det("csv", 0.90, "csv_consistent_columns", size)
        except csv.Error:
            pass
    if hint in ("json", "csv", "code"):
        return _det(hint, 0.55, "extension_hint_only", size)
    return _det("txt", 0.85, "utf8_text", size)


def detect_format(data: bytes, filename_hint: str | None = None) -> Detection:
    """Detect one of FORMATS from synthetic/real header bytes.

    Magic bytes outrank the filename hint; the hint only breaks ties
    inside the text family (txt/json/csv/code) and for empty input.
    """
    if not isinstance(data, (bytes, bytearray)):
        raise TypeError("data must be bytes")
    data = bytes(data)
    size = len(data)
    hint = None
    if filename_hint and "." in filename_hint:
        hint = EXT_TO_FORMAT.get(filename_hint.rsplit(".", 1)[-1].lower())

    if size == 0:
        if hint:
            return _det(hint, 0.40, "empty_extension_hint_only", size)
        return _det("unknown", 0.0, "empty_no_hint", size)

    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return _det("png", 0.99, "png_magic", size)
    if data.startswith(b"\xff\xd8\xff"):
        return _det("jpg", 0.99, "jpeg_magic", size)
    if data.startswith(b"%PDF-"):
        return _det("pdf", 0.98, "pdf_magic", size)
    if data[:4] in (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08"):
        return _zip_family(data, size)
    if size >= 12 and data[0:4] == b"RIFF" and data[8:12] == b"WAVE":
        return _det("wav", 0.98, "riff_wave", size)
    if data.startswith(b"OggS"):
        return _det("ogg", 0.97, "ogg_magic", size)
    if size >= 8 and data[4:8] == b"ftyp":
        return _det("mp4", 0.96, "mp4_ftyp_box", size)
    if data.startswith(b"ID3") or (
        size >= 2 and data[0] == 0xFF and data[1] in (0xFB, 0xF3, 0xF2)
    ):
        return _det("mp3", 0.95, "mp3_id3_or_frame_sync", size)

    body = data[3:] if data.startswith(b"\xef\xbb\xbf") else data
    try:
        text = body.decode("utf-8")
    except UnicodeDecodeError:
        return _det("unknown", 0.10, "binary_no_known_magic", size)
    if any((ord(ch) < 32 and ch not in "\t\r\n") or ord(ch) == 127
           for ch in text):
        return _det("unknown", 0.10, "control_chars_in_text", size)
    return _text_family(text, hint, size)


@dataclass(frozen=True)
class OutputPlan:
    format: str
    media_kind: str
    needs_encoder: bool   # True when a real encoder/renderer must plug in
    note: str


_TEXT_ENCODABLE = {"txt", "json", "csv", "code"}


def plan_output(fmt: str) -> OutputPlan:
    """What producing `fmt` honestly requires from a plugged-in backend."""
    if fmt not in FORMATS:
        raise ValueError(f"unsupported format: {fmt!r}")
    if fmt in _TEXT_ENCODABLE:
        return OutputPlan(fmt, MEDIA_KIND[fmt], False,
                          "stdlib_text_writer_sufficient")
    return OutputPlan(fmt, MEDIA_KIND[fmt], True,
                      "requires_platform_encoder_or_renderer_not_in_contract")
