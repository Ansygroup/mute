#!/usr/bin/env python3
"""Measure a local llama-server: TTFT, total time, tok/s, Arabic keyword tasks.
Usage: bench.py PORT LABEL"""
import json, sys, time, urllib.request

PORT = sys.argv[1]; LABEL = sys.argv[2]
TASKS = [
    ("ما عاصمة السعودية؟ أجب بكلمة واحدة فقط.", ["الرياض"]),
    ("لخّص بجملة واحدة: الاجتماع يوم الأحد الساعة الثالثة لمناقشة إطلاق التطبيق وتحديد الميزانية.", ["اجتماع", "الأحد"]),
    ("وش يعني «مباشرة»؟ اشرح باختصار بالعربي.", ["فور", "حالا", "حالاً", "بدون وسيط", "مباشر"]),
    ("عندي 12 تفاحة وأعطيت أخوي 5، كم يبقى عندي؟ أجب برقم فقط.", ["7", "٧"]),
    ("اكتب رسالة قصيرة مهذبة لعميل تطلب تأجيل الاجتماع إلى الغد.", ["اجتماع", "غد"]),
    ("صنّف الطلب التالي: «ادفع الفاتورة الآن» — هل هو دفع أم استفسار؟ أجب بكلمة واحدة.", ["دفع"]),
]

def ask(prompt):
    body = json.dumps({
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0, "max_tokens": 160, "stream": True,
        "chat_template_kwargs": {"enable_thinking": False},
    }).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}/v1/chat/completions",
                                 data=body, headers={"Content-Type": "application/json"})
    t0 = time.time(); ttft = None; text = ""; usage = None; timings = None
    with urllib.request.urlopen(req, timeout=300) as r:
        for raw in r:
            line = raw.decode("utf-8", "ignore").strip()
            if not line.startswith("data:"): continue
            data = line[5:].strip()
            if data == "[DONE]": break
            try: obj = json.loads(data)
            except Exception: continue
            if obj.get("usage"): usage = obj["usage"]
            if obj.get("timings"): timings = obj["timings"]
            for ch in obj.get("choices", []):
                piece = (ch.get("delta") or {}).get("content") or ""
                if piece:
                    if ttft is None: ttft = time.time() - t0
                    text += piece
    total = time.time() - t0
    return text.strip(), ttft, total, usage, timings

results = []
for i, (prompt, keys) in enumerate(TASKS):
    text, ttft, total, usage, timings = ask(prompt)
    ok = any(k in text for k in keys)
    results.append({"task": i + 1, "ok": ok, "ttft_s": round(ttft, 3) if ttft else None,
                    "total_s": round(total, 3), "usage": usage, "timings": timings,
                    "reply": text[:400]})
    print(f"[{LABEL}] task{i+1} ok={ok} ttft={ttft and round(ttft,2)}s total={round(total,2)}s reply={text[:120]!r}")

ok_n = sum(r["ok"] for r in results)
print(json.dumps({"label": LABEL, "success": f"{ok_n}/{len(TASKS)}",
                  "avg_ttft_s": round(sum(r["ttft_s"] or 0 for r in results) / len(results), 3),
                  "avg_total_s": round(sum(r["total_s"] for r in results) / len(results), 3),
                  "results": results}, ensure_ascii=False, indent=1))
