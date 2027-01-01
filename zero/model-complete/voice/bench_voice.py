#!/usr/bin/env python3
"""Measure Zero voice on real Arabic audio. Original bench code.

Warm timings (model loaded once, like a future resident sidecar) and
accuracy (WER/CER after Arabic normalisation) on the known-text
Arabic samples already on this machine, plus TTS timing/size.
A real human voice note can be passed with --real-note: only its
duration/language/timing are reported, never its words.

  voice/.venv/bin/python voice/bench_voice.py [--model base] [--beam 5]
      [--real-note path.ogg]
"""
import argparse
import json
import re
import subprocess
import time
import unicodedata
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
SAMPLES_DIR = Path.home() / "workspace/your_files/voice/arabic-samples"
KNOWN = [
    ("msa_greeting", "مرحباً بك في عيادة سامبل هاربر لطب الأسنان. أنا مساعد آلي، كيف أستطيع مساعدتك اليوم؟"),
    ("msa_hours", "نفتح من الأحد إلى الخميس، من الساعة التاسعة صباحاً حتى الخامسة مساءً."),
    ("egy_style", "أهلاً بيك، تحب تحجز ميعاد إمتى؟"),
    ("gulf_style", "هلا والله، شلون أقدر أساعدك؟ تبي تحجز موعد؟"),
]


def normalise(text):
    text = unicodedata.normalize("NFKC", text)
    text = re.sub(r"[\u064b-\u0652\u0640]", "", text)  # diacritics, tatweel
    for a, b in [("إ", "ا"), ("أ", "ا"), ("آ", "ا"), ("ى", "ي"),
                 ("ة", "ه"), ("ؤ", "و"), ("ئ", "ي")]:
        text = text.replace(a, b)
    text = re.sub(r"[^\w\s]", " ", text, flags=re.UNICODE)
    return re.sub(r"\s+", " ", text).strip().lower()


def edit_distance(ref, hyp):
    dp = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        prev, dp[0] = dp[0], i
        for j, h in enumerate(hyp, 1):
            cur = dp[j]
            dp[j] = min(dp[j] + 1, dp[j - 1] + 1, prev + (r != h))
            prev = cur
    return dp[-1]


def decode(path):
    import numpy as np
    proc = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path),
         "-ac", "1", "-ar", "16000", "-f", "s16le", "-"],
        capture_output=True, timeout=120)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.decode("utf-8", "replace")[:300])
    return np.frombuffer(proc.stdout, dtype=np.int16).astype(np.float32) / 32768.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="base")
    ap.add_argument("--beam", type=int, default=5)
    ap.add_argument("--skip-tts", action="store_true")
    ap.add_argument("--real-note", default=None,
                    help="human voice note: timing/language only, text withheld")
    args = ap.parse_args()
    out = {"model": args.model, "beam": args.beam, "stt": [], "tts": []}

    from faster_whisper import WhisperModel
    # Offline by construction: use the downloaded snapshot directly and
    # refuse any network fetch (bench must never upload or download).
    snap_root = (HERE / "models/whisper"
                 / f"models--Systran--faster-whisper-{args.model}" / "snapshots")
    snap = next((s for s in sorted(snap_root.iterdir())
                 if (s / "model.bin").is_file()), None) \
        if snap_root.is_dir() else None
    if snap is None:
        raise SystemExit(f"whisper model {args.model!r} not downloaded "
                         f"under {snap_root}; bench is offline-only")
    t0 = time.perf_counter()
    model = WhisperModel(str(snap), device="cpu", compute_type="int8",
                         cpu_threads=4, local_files_only=True)
    out["stt_load_ms"] = round((time.perf_counter() - t0) * 1000, 1)

    total_ref = total_err = total_cref = total_cerr = 0
    for name, ref in KNOWN:
        path = SAMPLES_DIR / f"piper_ar_JO-clartts-medium_{name}.wav"
        audio = decode(path)
        secs = len(audio) / 16000
        t0 = time.perf_counter()
        segs, info = model.transcribe(audio, language="ar",
                                      beam_size=args.beam, vad_filter=True)
        hyp = " ".join(s.text.strip() for s in segs).strip()
        dt = time.perf_counter() - t0
        r, h = normalise(ref).split(), normalise(hyp).split()
        err = edit_distance(r, h)
        cerr = edit_distance(list(normalise(ref).replace(" ", "")),
                             list(normalise(hyp).replace(" ", "")))
        total_ref += len(r); total_err += err
        total_cref += len(normalise(ref).replace(" ", "")); total_cerr += cerr
        out["stt"].append({
            "sample": name, "audio_seconds": round(secs, 2),
            "transcribe_ms": round(dt * 1000, 1),
            "realtime_factor": round(dt / secs, 3),
            "wer": round(err / len(r), 3) if r else None,
            "reference": ref, "hypothesis": hyp})
    out["stt_wer_overall"] = round(total_err / total_ref, 3)
    out["stt_cer_overall"] = round(total_cerr / total_cref, 3)

    if args.real_note:
        audio = decode(Path(args.real_note))
        secs = len(audio) / 16000
        t0 = time.perf_counter()
        segs, info = model.transcribe(audio, language=None,
                                      beam_size=args.beam, vad_filter=True)
        text = " ".join(s.text.strip() for s in segs).strip()
        dt = time.perf_counter() - t0
        out["real_note"] = {
            "audio_seconds": round(secs, 2),
            "transcribe_ms": round(dt * 1000, 1),
            "realtime_factor": round(dt / secs, 3),
            "detected_language": info.language,
            "language_probability": round(float(info.language_probability), 3),
            "transcript_chars": len(text),
            "transcript_words": len(text.split()),
            "note": "words withheld from report; no ground truth, so no WER"}

    if args.skip_tts:
        print(json.dumps(out, ensure_ascii=False, indent=1)); return
    from piper_tts import PiperVoice
    for lang, voice_file, text in [
        ("ar", "ar_JO-clartts-medium.onnx",
         "مرحباً، أنا زيرو، نموذج ميوت المحلي. أستطيع أن أسمعك وأن أتكلم معك الآن دون أن يغادر صوتك هذا الجهاز."),
        ("en", "en_US-joe-medium.onnx",
         "Hello, I am Zero, Mute's local model. I can hear you and speak to you now, and your voice never leaves this device."),
    ]:
        t0 = time.perf_counter()
        voice = PiperVoice.load(str(HERE / "models" / voice_file))
        load_ms = (time.perf_counter() - t0) * 1000
        dest = HERE / "out" / f"bench-{lang}.wav"
        dest.parent.mkdir(parents=True, exist_ok=True)
        runs = []
        for _ in range(3):
            t0 = time.perf_counter()
            with wave.open(str(dest), "wb") as wav:
                voice.synthesize_wav(text, wav)
            runs.append(round((time.perf_counter() - t0) * 1000, 1))
        with wave.open(str(dest), "rb") as wav:
            secs = wav.getnframes() / wav.getframerate()
        out["tts"].append({
            "lang": lang, "voice": voice_file, "chars": len(text),
            "load_ms": round(load_ms, 1), "synth_ms_runs": runs,
            "synth_ms_median": sorted(runs)[1],
            "audio_seconds": round(secs, 2),
            "realtime_factor_median": round(sorted(runs)[1] / 1000 / secs, 3),
            "wav_bytes": dest.stat().st_size, "file": str(dest)})

    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
