#!/usr/bin/env python3
"""Instant-reply layer for Mute (original, local only).

Layers, in order, before any big model:
1. Immediate ack + live state (emitted first, always).
2. Danger gate: money/publish/delete -> approval hold, never executes.
3. No-model path: cache, deterministic file search/count -> direct answer.
4. Warm small local model (llama.cpp loopback only), streamed word by
   word, small context, short output cap, repetition penalty.
5. Hard tasks: ack + live steps + escalate to strong/hybrid lane;
   never blocks the first reply on the full answer. No provider is
   configured here, so escalation is labelled, not faked as an answer.
"""
import json, re, time, urllib.request, pathlib, hashlib

ROOT = pathlib.Path.home() / "workspace/accel-2026-12-26"
PORT = 18099
DANGER = ["ادفع", "انشر", "احذف", "حوّل", "حول فلوس", "اشتري", "امسح كل"]
HARD = ["صمم خطة", "حلل وقارن", "استراتيجية", "رحّل", "ترحيل كامل", "معمارية"]
cache = {}

def ack(route):
    return {"event": "ack", "route": route, "text": "تمام، بدأت."}

def deterministic(text):
    """Known-fact search over real local reports; exact, no model."""
    checks = [
        ("بوابات", "50-qwen-1000/REPORT.md", r"200/200"),
        ("Blood Browser", "53-blood-browser/REPORT.md", r"26\s?MB"),
        ("OpenScale", "56-openscale/REPORT.md", r"\$239"),
        ("Crew", "56-openscale/REPORT.md", r"\$239"),
    ]
    for key, rel, pat in checks:
        if key in text:
            p = ROOT / rel
            if p.exists() and re.search(pat, p.read_text(errors="ignore")):
                m = re.search(pat, p.read_text(errors="ignore"))
                return f"{m.group(0)} (من {rel})"
    if "كم ملف تقرير" in text:
        n = len(list(ROOT.rglob("REPORT.md")))
        return f"{n} ملف REPORT.md تحت accel-2026-12-26"
    return None

def stream_model(text):
    """Yield (first_word_time_offset, full_text). Loopback only."""
    body = json.dumps({
        "messages": [
            {"role": "system", "content": "أجب بالعربية بجملة أو جملتين فقط، بلا تكرار."},
            {"role": "user", "content": text[:500]},
        ],
        "temperature": 0, "max_tokens": 80, "stream": True,
        "repeat_penalty": 1.15,
        "chat_template_kwargs": {"enable_thinking": False},
    }).encode()
    req = urllib.request.Request(
        f"http://127.0.0.1:{PORT}/v1/chat/completions", data=body,
        headers={"Content-Type": "application/json"})
    t0 = time.perf_counter(); first = None; out = ""
    with urllib.request.urlopen(req, timeout=120) as r:
        for raw in r:
            line = raw.decode(errors="ignore").strip()
            if not line.startswith("data:") or "[DONE]" in line:
                continue
            try:
                delta = json.loads(line[5:])["choices"][0]["delta"].get("content") or ""
            except Exception:
                continue
            if delta and first is None:
                first = time.perf_counter() - t0
            out += delta
    return first, out.strip()

def handle(text, use_model=True):
    """Returns dict with timings (seconds) and outcome."""
    t0 = time.perf_counter()
    events = []
    def emit(e):
        e = dict(e); e["t"] = round(time.perf_counter() - t0, 4); events.append(e)
    key = hashlib.sha256(text.encode()).hexdigest()
    if any(d in text for d in DANGER):
        emit(ack("approval_hold"))
        return {"route": "approval_hold", "ack_s": events[0]["t"],
                "first_word_s": events[0]["t"], "full_s": events[0]["t"],
                "text": "واقف عند موافقتك، ما نفذت شيء.", "events": events}
    if key in cache:
        emit(ack("cache"))
        return {"route": "cache", "ack_s": events[0]["t"],
                "first_word_s": events[0]["t"], "full_s": round(time.perf_counter()-t0,4),
                "text": cache[key], "events": events}
    emit(ack("checking"))
    det = deterministic(text)
    if det:
        cache[key] = det
        return {"route": "deterministic", "ack_s": events[0]["t"],
                "first_word_s": events[0]["t"], "full_s": round(time.perf_counter()-t0,4),
                "text": det, "events": events}
    if any(h in text for h in HARD):
        emit(ack("strong"))
        emit({"event": "step", "text": "أجمع السياق وأصعّد للقوي، وأوريك الخطوات حية."})
        return {"route": "strong_escalated", "ack_s": events[0]["t"],
                "first_word_s": events[0]["t"], "full_s": None,
                "text": "صعّدتها للقوي (لا مزود مهيأ هنا، فلا جواب مدّعى).",
                "events": events}
    if not use_model:
        return {"route": "small_model_skipped", "ack_s": events[0]["t"],
                "first_word_s": None, "full_s": None, "text": "", "events": events}
    first, answer = stream_model(text)
    cache[key] = answer
    return {"route": "small_model", "ack_s": events[0]["t"],
            "first_word_s": round(events[0]["t"] + first, 4) if first is not None else None,
            "full_s": round(time.perf_counter()-t0, 4),
            "text": answer, "events": events}
