#!/usr/bin/env python3
"""Zero talk bench (original): measure the local Qwen model two ways.

1) Direct llama.cpp /completion with stream=true, using the exact
   ChatML prompt shape Mute's local_free.rs sends: time to first
   token (TTFT), generation tok/s from the server's own timings,
   wall time, reply text.
2) Through Mute itself: POST /api/message (non-streaming, so this
   is time-to-full-reply through Zero routing + local model).

Also reports RSS / peak RSS (VmHWM) of the llama-server and Mute
processes from /proc. Loopback only. No accounts, no keys, no money.
"""
import json
import sys
import time
import urllib.request

LLAMA = "http://127.0.0.1:18080"
MUTE = "http://127.0.0.1:18765"
SYSTEM = ("You are Mute's local assistant (Zero talk). Answer briefly and "
          "directly, in the same language as the user, with no preamble. "
          "Use the context only if it is relevant to the question; ignore "
          "internal metadata. Do not invent facts.")

QUESTIONS = [
    ("ar", "ايش الفرق بين الذاكرة المؤقتة والتخزين الدائم في الكمبيوتر؟ جاوب باختصار"),
    ("ar", "كيف أرتب مهامي اليوم إذا عندي ثلاث مهام مهمة ووقتي ضيق؟"),
    ("en", "What is the difference between RAM and storage? Answer briefly."),
    ("en", "How do I plan my day if I have three important tasks and little time?"),
]


def rss_kib(pid):
    out = {}
    try:
        with open(f"/proc/{pid}/status") as f:
            for line in f:
                for k in ("VmRSS:", "VmHWM:"):
                    if line.startswith(k):
                        out[k[:-1]] = int(line.split()[1])
    except OSError:
        pass
    return out


def direct_stream(question):
    full = (f"<|im_start|>system\n{SYSTEM}<|im_end|>\n"
            f"<|im_start|>user\n{question}<|im_end|>\n"
            f"<|im_start|>assistant\n")
    payload = json.dumps({
        "prompt": full, "n_predict": 128, "temperature": 0.3,
        "repeat_penalty": 1.2,
        "stop": ["<|im_end|>"], "stream": True,
    }).encode()
    req = urllib.request.Request(
        LLAMA + "/completion", data=payload,
        headers={"Content-Type": "application/json"})
    t0 = time.perf_counter()
    ttft = None
    text = ""
    timings = {}
    with urllib.request.urlopen(req, timeout=180) as resp:
        for raw in resp:
            line = raw.decode("utf-8", "replace").strip()
            if not line.startswith("data:"):
                continue
            chunk = json.loads(line[5:])
            piece = chunk.get("content", "")
            if piece and ttft is None:
                ttft = time.perf_counter() - t0
            text += piece
            if chunk.get("timings"):
                timings = chunk["timings"]
    wall = time.perf_counter() - t0
    pred_n = timings.get("predicted_n")
    pred_ms = timings.get("predicted_ms")
    prompt_n = timings.get("prompt_n")
    prompt_ms = timings.get("prompt_ms")
    return {
        "ttft_s": round(ttft, 3) if ttft is not None else None,
        "wall_s": round(wall, 3),
        "prompt_tokens": prompt_n,
        "prompt_tok_s": round(prompt_n / (prompt_ms / 1000), 2)
        if prompt_n and prompt_ms else None,
        "gen_tokens": pred_n,
        "gen_tok_s": round(pred_n / (pred_ms / 1000), 2)
        if pred_n and pred_ms else None,
        "reply": text.strip(),
    }


def via_mute(question):
    payload = json.dumps({"text": question}).encode()
    req = urllib.request.Request(
        MUTE + "/api/message", data=payload,
        headers={"Content-Type": "application/json"})
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=180) as resp:
        body = json.loads(resp.read())
    wall = time.perf_counter() - t0
    return {
        "wall_s": round(wall, 3),
        "outcome": body.get("outcome"),
        "route": body.get("route"),
        "lane": body.get("lane"),
        "cache_hit": body.get("cache_hit"),
        "instant_route": body.get("instant_route"),
        "reply": body.get("text", ""),
    }


def main():
    llama_pid = int(sys.argv[1]) if len(sys.argv) > 1 else 0
    mute_pid = int(sys.argv[2]) if len(sys.argv) > 2 else 0
    results = {"direct": [], "via_mute": []}
    for lang, q in QUESTIONS:
        r = direct_stream(q)
        r.update(lang=lang, question=q)
        results["direct"].append(r)
        print(f"[direct {lang}] ttft={r['ttft_s']}s wall={r['wall_s']}s "
              f"gen={r['gen_tokens']}tok @{r['gen_tok_s']}tok/s "
              f"prompt={r['prompt_tokens']}tok @{r['prompt_tok_s']}tok/s")
        print(f"  Q: {q}\n  A: {r['reply'][:400]}")
    for lang, q in QUESTIONS:
        # Distinct wording so Mute's reply cache cannot answer instead
        # of the model; same meaning, measured through the real path.
        q2 = q + (" (باختصار)" if lang == "ar" else " (briefly)")
        r = via_mute(q2)
        r.update(lang=lang, question=q2)
        results["via_mute"].append(r)
        print(f"[mute {lang}] wall={r['wall_s']}s outcome={r['outcome']} "
              f"route={r['route']} lane={r['lane']} cache={r['cache_hit']}")
        print(f"  Q: {q2}\n  A: {r['reply'][:400]}")
    if llama_pid:
        results["llama_rss_kib"] = rss_kib(llama_pid)
        print("llama-server memory KiB:", results["llama_rss_kib"])
    if mute_pid:
        results["mute_rss_kib"] = rss_kib(mute_pid)
        print("mute memory KiB:", results["mute_rss_kib"])
    with open("zero-talk/bench-results.json", "w") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    print("wrote zero-talk/bench-results.json")


if __name__ == "__main__":
    main()
