#!/usr/bin/env python3
"""zero_moe_head -- original MoE head for Zero (stdlib only, local).

One Zero face, internal derivatives. The head scores a request against
8 specialist derivatives (security, code, media, game, research,
creative, phone, data), always keeps the shared `core` expert for the
instant reply, and picks top-1 (top-2 only for compound requests).
Confidence is margin+coverage based; below threshold the head ABSTAINS
and escalates to big Zero instead of guessing -- a wrong confident
route is worse than an honest escalate. Danger/privacy gates override
routing: secrets/payment/delete never go to a specialist silently.

Output carries a Blood metadata packet (JSON v1): derivative names,
confidence, action, danger, privacy. Metadata only -- no user text,
no secrets, no accounts/payment through Blood.

Honest limits: keyword scoring is shallow by design; confidence is
hand-shaped, not trained/calibrated on real data; unseen languages
and paraphrase mostly escalate (measured in bench.py). Derivatives
are skills/routes today, not trained specialist models.
"""
import json
import math
import re
import unicodedata

DERIVATIVES = ["security", "code", "media", "game",
               "research", "creative", "phone", "data"]
SHARED = "core"  # always-on shared expert, instant reply

# Small multilingual keyword lexicon (en + ar + a few global terms).
LEXICON = {
    "security": "password secret token hack vulnerability encrypt permission audit phishing malware كلمة السر كلمه السر اختراق ثغرة ثغره تشفير صلاحية صلاحيه تصيد برمجيات خبيثة أمان امان",
    "code": "code bug function compile debug refactor api python rust javascript error stack كود برمجة برمجه خطأ دالة داله تصحيح تجميع واجهة برمجية",
    "media": "image video audio photo voice music edit render thumbnail صورة صوره فيديو صوت موسيقى مونتاج تعديل صوتي",
    "game": "game level player quest boss score gameplay لعبة لعبه مرحلة مرحلة لاعب مهمة مهمه نقاط",
    "research": "research study paper compare sources evidence survey بحث دراسة دراسه ورقة ورقه مقارنة مقارنه مصادر أدلة ادله",
    "creative": "story poem write slogan script idea brainstorm قصة قصه قصيدة قصيده اكتب شعار سيناريو فكرة فكره",
    "phone": "phone call sms notification battery screen app install هاتف جوال مكالمة مكالمه رسالة رساله إشعار اشعار بطارية بطاريه شاشة شاشه تطبيق",
    "data": "data csv table chart database query spreadsheet dataset بيانات جدول رسم قاعدة بيانات استعلام ملف اكسل",
}
DANGER = "delete pay payment transfer buy purchase remove account حذف ادفع دفع حوّل حول اشتري شراء احذف حساب"
SECRET = "recovery seed otp الاسترداد التحقق"
SECRET_MENTION = "password secret token السر"
_TOKEN = re.compile(r"[^\W_]+", re.UNICODE)


def _fold(text):
    text = unicodedata.normalize("NFKD", (text or "").lower())
    text = "".join(c for c in text if not unicodedata.combining(c))
    return (text.replace("إ", "ا").replace("أ", "ا").replace("آ", "ا")
                .replace("ة", "ه").replace("ى", "ي"))


def _tokens(text):
    return _TOKEN.findall(_fold(text))


_LEX = {d: set(_tokens(w)) for d, w in LEXICON.items()}
_DANGER = set(_tokens(DANGER))
_SECRET = set(_tokens(SECRET))
_SECRET_MENTION = set(_tokens(SECRET_MENTION))
# multi-word Arabic secret phrase handled by token co-occurrence below


def route(text, *, abstain_below=0.45, compound_ratio=0.6):
    """Return head decision dict. Never raises on odd input."""
    toks = _tokens(text)
    tokset = set(toks)
    scores = {}
    for d in DERIVATIVES:
        hits = len(tokset & _LEX[d])
        scores[d] = hits / math.sqrt(max(1, len(tokset))) if hits else 0.0
    ranked = sorted(scores.items(), key=lambda kv: -kv[1])
    top, top_s = ranked[0]
    second, second_s = ranked[1]
    total = sum(scores.values())
    # confidence: share of evidence + margin over runner-up, squashed
    share = top_s / total if total else 0.0
    margin = (top_s - second_s) / top_s if top_s else 0.0
    confidence = round(0.65 * share + 0.35 * margin, 4) if top_s else 0.0
    if top_s and second_s >= compound_ratio * top_s:
        # compound request: confidence from top-2 evidence share
        confidence = max(confidence,
                         round(0.8 * (top_s + second_s) / total, 4)
                         if total else 0.0)

    # disclosure-grade secrets block; mere mention (audit) only gates
    danger = 3 if (tokset & _SECRET) else (
        2 if (tokset & _DANGER or tokset & _SECRET_MENTION) else 0)
    privacy = 3 if (tokset & _SECRET) else (
        2 if (tokset & _SECRET_MENTION) else 0)

    specialists = []
    if danger >= 3:
        action = "block"            # secrets never routed onward
    elif danger == 2 and confidence < abstain_below:
        action = "ask_confirm"      # confirm first, then big Zero decides
    elif confidence < abstain_below or top_s == 0:
        action = "escalate_big"     # abstain: honest, not a guess
    else:
        action = "ask_confirm" if danger == 2 else "answer"
        specialists = [top]
        if second_s >= compound_ratio * top_s and second_s > 0:
            specialists.append(second)   # compound: at most 2 routed

    return {
        "face": "Zero",                      # user sees one Zero only
        "shared": SHARED,                    # always-on shared expert
        "specialists": specialists,          # 0..2 internal derivatives
        "confidence": confidence,
        "action": action,                    # answer|ask_confirm|block|escalate_big
        "danger": danger, "privacy": privacy,
        "scores": {d: round(s, 4) for d, s in ranked if s > 0},
        # Blood metadata packet: names/numbers only, no user text/secrets
        "blood_meta": {"v": 1, "shared": SHARED, "derivatives": specialists,
                       "confidence": confidence, "action": action,
                       "danger": danger, "privacy": privacy},
    }


if __name__ == "__main__":
    import sys
    print(json.dumps(route(" ".join(sys.argv[1:])), ensure_ascii=False))
