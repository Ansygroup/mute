"""Synthetic header fixtures: minimal bytes per format, built in memory.

These are detection fixtures, not valid playable/renderable media.
Nothing here is a real file, recording, image, or user datum.
"""
from __future__ import annotations

import io
import zipfile


def _zip_bytes(members: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, payload in members.items():
            zf.writestr(name, payload)
    return buf.getvalue()


def synthetic_samples() -> dict[str, tuple[bytes, str]]:
    """format -> (bytes, filename hint), one canonical sample per format."""
    return {
        "txt": (b"hello zero\nplain synthetic text\n", "note.txt"),
        "json": (b'{"zero": true, "n": 1}', "data.json"),
        "csv": (b"name,value\nalpha,1\nbeta,2\n", "table.csv"),
        "pdf": (b"%PDF-1.7\n% synthetic\n", "doc.pdf"),
        "zip": (_zip_bytes({"a.txt": b"a"}), "bundle.zip"),
        "docx": (_zip_bytes({"word/document.xml": b"<w/>",
                             "[Content_Types].xml": b"<t/>"}), "doc.docx"),
        "xlsx": (_zip_bytes({"xl/workbook.xml": b"<w/>",
                             "[Content_Types].xml": b"<t/>"}), "sheet.xlsx"),
        "pptx": (_zip_bytes({"ppt/presentation.xml": b"<p/>",
                             "[Content_Types].xml": b"<t/>"}), "deck.pptx"),
        "png": (b"\x89PNG\r\n\x1a\n" + b"\x00" * 16, "img.png"),
        "jpg": (b"\xff\xd8\xff\xe0" + b"\x00" * 16, "img.jpg"),
        "mp3": (b"ID3\x04\x00" + b"\x00" * 16, "sound.mp3"),
        "wav": (b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 8, "s.wav"),
        "ogg": (b"OggS\x00" + b"\x00" * 16, "sound.ogg"),
        "mp4": (b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 8, "clip.mp4"),
        "code": (b"def synthetic():\n    return 1\n", "mod.py"),
    }
