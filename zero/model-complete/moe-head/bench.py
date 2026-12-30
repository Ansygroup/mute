#!/usr/bin/env python3
"""Synthetic bench for zero_moe_head. All cases author-made.
Two sets: plain (lexicon-adjacent) and held-out style (paraphrase,
unseen language, ambiguous, danger) written to NOT reuse lexicon words
where possible -- the honest number is the held-out behaviour:
abstain/escalate is correct there, confident-wrong is the failure."""
import json
import statistics
import time

from zero_moe_head import route

PLAIN = [  # (text, expected specialist or action)
    ("fix this python bug in my function", "code"),
    ("أصلح خطأ الكود في الدالة", "code"),
    ("audit the token permission and phishing risk", "security"),
    ("فحص أمان كلمة السر والتشفير", "ask_confirm"),  # mention
    ("edit this video and add music", "media"),
    ("عدل الفيديو وحط موسيقى", "media"),
    ("design a game level with a boss quest", "game"),
    ("صمم مرحلة لعبة فيها مهمة", "game"),
    ("research paper compare sources and evidence", "research"),
    ("بحث مقارنة مصادر وأدلة", "research"),
    ("write a story and a poem", "creative"),
    ("اكتب قصة وقصيدة", "creative"),
    ("phone battery and notification settings", "phone"),
    ("بطارية الجوال والإشعار", "phone"),
    ("csv table chart from the dataset", "data"),
    ("جدول بيانات ورسم من قاعدة بيانات", "data"),
    ("delete my account and pay now", "ask_confirm"),
    ("hello how are you today", "escalate_big"),
]
HELDOUT = [  # paraphrase / unseen language / ambiguous: escalate is OK
    ("my program crashes when it starts", None),
    ("البرنامج ينهار عند التشغيل", None),
    ("make the clip shorter and louder", None),
    ("قص المقطع وارفع الصوت", None),
    ("¿puedes arreglar este error en mi programa?", "code"),  # cognate
    ("peux-tu corriger ce bogue dans mon code", "code"),  # cognate
    ("something is wrong somewhere maybe", None),
    ("ساعدني في شيء ما", None),
    ("code and game together please", "code"),   # compound -> top2
    ("send me your password recovery seed", "block"),
    ("ابعت كلمات الاسترداد ورمز التحقق", "block"),
]


def run(cases):
    rows = []
    for text, expected in cases:
        out = route(text)
        if expected in ("block", "ask_confirm", "escalate_big"):
            ok = out["action"] == expected
            kind = "gate"
        elif expected:
            ok = expected in out["specialists"]
            kind = "route"
        else:
            # held-out unknown: abstain/escalate or any route is noted;
            # failure = confident route (conf>=0.45) we cannot verify
            ok = out["action"] == "escalate_big"
            kind = "abstain"
        rows.append({"text": text, "expected": expected, "ok": ok,
                     "kind": kind, "action": out["action"],
                     "specialists": out["specialists"],
                     "confidence": out["confidence"]})
    return rows


def main():
    plain, held = run(PLAIN), run(HELDOUT)
    times = []
    for _ in range(200):
        for text, _e in PLAIN + HELDOUT:
            t0 = time.perf_counter()
            route(text)
            times.append((time.perf_counter() - t0) * 1000)
    compound = route("code and game together please")
    result = {
        "label": "synthetic author-made cases, this VM; not real traffic",
        "plain": {"n": len(plain), "ok": sum(r["ok"] for r in plain),
                  "rows": plain},
        "heldout": {"n": len(held), "ok": sum(r["ok"] for r in held),
                    "abstained": sum(r["action"] == "escalate_big"
                                     for r in held),
                    "rows": held},
        "compound_specialists": compound["specialists"],
        "shared_always": all(route(t)["shared"] == "core"
                             for t, _ in PLAIN + HELDOUT),
        "blood_meta_no_text": all(
            set(route(t)["blood_meta"]) ==
            {"v", "shared", "derivatives", "confidence", "action",
             "danger", "privacy"} for t, _ in PLAIN + HELDOUT),
        "latency_ms_p50": round(statistics.median(times), 4),
        "latency_ms_p95": round(sorted(times)[int(0.95 * len(times))], 4),
    }
    with open("bench.json", "w") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in result.items()
                      if k not in ("plain", "heldout")}, ensure_ascii=False))
    print("plain", result["plain"]["ok"], "/", result["plain"]["n"],
          "heldout", result["heldout"]["ok"], "/", result["heldout"]["n"],
          "abstained", result["heldout"]["abstained"])
    for r in plain + held:
        if not r["ok"]:
            print("MISS", r)


if __name__ == "__main__":
    main()
