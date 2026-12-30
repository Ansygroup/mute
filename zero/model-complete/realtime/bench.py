#!/usr/bin/env python3
"""Measure Zero realtime prototype on synthetic stand-ins only."""
import io
import json
import statistics
import time
import zipfile

from zero_realtime import ZeroRealtime, detect_format, select_output


def pct(xs, p):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(p / 100 * len(xs)))]


def make_zip(inner):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr(inner, "x")
    return buf.getvalue()


def main():
    r = {}

    # --- time to first ack + first partial (Blood routing) ---
    ack_ms, partial_ms = [], []
    for i in range(60):
        rt = ZeroRealtime(use_blood=True)
        t0 = time.perf_counter()
        rt.submit_text("fix this code bug please", stream_tokens=8,
                       token_delay=0.001)
        rt.wait_idle()
        ack = next(t for t, k, _ in rt.out if k == "ack")
        part = next(t for t, k, _ in rt.out if k == "partial")
        ack_ms.append((ack - t0) * 1000)
        partial_ms.append((part - t0) * 1000)
    r["ack_ms"] = {"p50": round(statistics.median(ack_ms), 3),
                   "p95": round(pct(ack_ms, 95), 3), "n": len(ack_ms)}
    r["first_partial_ms"] = {"p50": round(statistics.median(partial_ms), 3),
                             "p95": round(pct(partial_ms, 95), 3),
                             "n": len(partial_ms)}

    # --- decision latency: Blood vs fallback ---
    for label, use_blood in (("blood", True), ("fallback", False)):
        rt = ZeroRealtime(use_blood=use_blood)
        for i in range(100):
            rt.decide("ابحث عن احدث اخبار الذكاء الاصطناعي وقارن" if i % 2
                      else "search latest research and compare models")
        r[f"decision_{label}_ms"] = {
            "p50": round(statistics.median(rt.decision_ms), 3),
            "p95": round(pct(rt.decision_ms, 95), 3), "n": 100}

    # --- interrupt latency + cancellation correctness ---
    lat, cancelled_ok, redirected_ok = [], 0, 0
    for i in range(50):
        rt = ZeroRealtime(use_blood=True)
        rt.submit_text("write a long story about the sea",
                       stream_tokens=200, token_delay=0.002)
        time.sleep(0.02)
        lat.append(rt.interrupt("draw an image instead"))
        rt.wait_idle()
        kinds = [k for _, k, _ in rt.out]
        if "cancelled" in kinds and kinds.count("final") <= 1:
            cancelled_ok += 1
        dec = [p for _, k, p in rt.out if k == "decision"]
        if dec and dec[-1]["derivative"] == "media":
            redirected_ok += 1
    r["interrupt_ms"] = {"p50": round(statistics.median(lat), 3),
                         "p95": round(pct(lat, 95), 3), "n": len(lat)}
    r["cancellation"] = {"cancelled_ok": cancelled_ok, "of": 50,
                         "redirected_to_media": redirected_ok}

    # --- events/sec: screen + audio-silence + file events (no decision) ---
    rt = ZeroRealtime(use_blood=True)
    cells = [0] * 400
    rt.submit_screen(cells)
    n = 5000
    t0 = time.perf_counter()
    for i in range(n):
        c = list(cells)
        c[i % 400] = 1  # 0.25% change = not meaningful
        rt.submit_screen(c)
        rt.submit_audio_frame(0.01, "")  # silence
    dt = time.perf_counter() - t0
    r["events_per_sec"] = {"events": n * 2, "per_sec": round(n * 2 / dt),
                           "screen_ignored": rt.stats["screen_ignored"],
                           "screen_redecided": rt.stats["screen_redecided"]}

    # --- meaningful screen change triggers re-decision ---
    rt = ZeroRealtime(use_blood=True)
    rt.submit_screen([0] * 400)
    small = [0] * 400; small[0] = 1
    big = [1] * 200 + [0] * 200
    r["screen_meaningful"] = {"small_ignored": rt.submit_screen(small) is False,
                              "big_redecided": rt.submit_screen(big) is True}

    # --- format detection on synthetic headers ---
    cases = [
        ("txt", b"hello world this is plain text\nsecond line here"),
        ("json", b'{"a": 1, "b": [2, 3]}'),
        ("csv", b"name,age,city\nansy,30,cairo\nzero,1,cloud"),
        ("pdf", b"%PDF-1.7\n%synthetic"),
        ("zip", make_zip("readme.txt")),
        ("docx", make_zip("word/document.xml")),
        ("xlsx", make_zip("xl/workbook.xml")),
        ("pptx", make_zip("ppt/presentation.xml")),
        ("png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 32),
        ("jpg", b"\xff\xd8\xff\xe0" + b"\x00" * 32),
        ("mp3", b"ID3\x03\x00" + b"\x00" * 32),
        ("mp3", b"\xff\xfb\x90\x00" + b"\x00" * 32),
        ("wav", b"RIFF\x24\x00\x00\x00WAVEfmt "),
        ("mp4", b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 16),
        ("code", b"def hello():\n    return 42\n"),
        ("code", b"fn main() { println!(\"hi\"); }"),
    ]
    ok = sum(1 for want, data in cases if detect_format(data) == want)
    r["format_detection"] = {"correct": ok, "of": len(cases),
                             "formats": sorted({w for w, _ in cases})}

    # --- output format selection ---
    outs = [("send it as pdf", "pdf"), ("اعملها فيديو mp4", "mp4"),
            ("excel spreadsheet please", "xlsx"), ("voice mp3", "mp3"),
            ("just answer", "txt"), ("draw an image", "png")]
    ok = sum(1 for text, want in outs if select_output(text) == want)
    r["output_selection"] = {"correct": ok, "of": len(outs)}

    r["synthetic"] = True
    r["note"] = ("Stand-ins only: no real mic/camera/screen, partial tokens "
                 "are generated text, Blood binary spawned per decision.")
    print(json.dumps(r, ensure_ascii=False, indent=1))
    with open("bench.json", "w") as f:
        json.dump(r, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
