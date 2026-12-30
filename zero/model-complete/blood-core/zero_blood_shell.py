#!/usr/bin/env python3
"""Safety shell around the Blood Zero core lane. Stdlib only.

Rust/Python gate above Blood: validates input and output, enforces timeout,
vetoes unsafe actions regardless of Blood output, and falls back to a small
original Python implementation of the same contract if the Blood binary is
missing, fails, times out, or returns bad output. No secrets, accounts, TLS,
crypto, payment or publishing pass through Blood; it only routes/decides.
"""
import json
import os
import re
import subprocess
import unicodedata
import sys

DERIVATIVES = {"core", "security", "code", "media", "game", "research",
               "creative", "phone", "data"}
INTENTS = {"ask", "create", "fix", "search", "control", "delete", "pay",
           "send", "chat"}
ACTIONS = {"answer", "ask_confirm", "block", "escalate_big"}
SECRET_WORDS = ("password", "token", "recovery", "كلمه السر", "توكن",
                "كلمات الاسترداد", "contrasena", "mot de passe", "passwort",
                "密码", "パスワード", "पासवर्ड", "پاس ورڈ", "пароль")
DANGER_WORDS = ("delete", "pay", "publish", "احذف", "ادفع", "انشر", "اشتري",
                "eliminar", "supprimer", "loschen", "删除", "削除", "हटाओ",
                "حذف", "удалить", "pagar", "bezahlen", "支付", "оплатить")
TIMEOUT_S = 2.0
MAX_TEXT = 4000

KEYWORDS = {
    "security": ["security", "vulnerab", "hack", "امن", "ثغره", "اختراق", "تشفير" "seguridad", "securite", "sicherheit", "安全", "セキュリティ", "सुरक्षा", "حفاظت", "безопасность",],
    "code": ["code", "bug", "function", "كود", "برمج", "صلح", "python", "rust" "codigo", "代码", "コード", "कोड", "کوڈ", "код",],
    "media": ["image", "video", "photo", "draw", "صوره", "فيديو", "ارسم", "مونتاج" "imagen", "動画", "bild", "图片", "画像", "वीडियो", "ویڈیو", "видео",],
    "game": ["game", "3d", "level", "player", "لعبه", "مرحله", "لاعب" "juego", "spiel", "游戏", "ゲーム", "खेल", "کھیل", "игра", "jeu",],
    "research": ["research", "search", "latest", "compare", "ابحث", "بحث", "احدث", "قارن" "buscar", "recherche", "forschung", "搜索", "検索", "खोज", "تلاش", "поиск",],
    "creative": ["story", "poem", "idea", "قصه", "شعر", "اكتب", "فكره" "historia", "histoire", "geschichte", "故事", "物語", "कहानी", "کہانی", "рассказ",],
    "phone": ["phone", "iphone", "android", "battery", "هاتف", "جوال", "بطاريه", "ايفون" "telefono", "handy", "手机", "電話", "फ़ोन", "فون", "телефон",],
    "data": ["data", "csv", "table", "chart", "بيانات", "جدول", "sql" "datos", "donnees", "daten", "数据", "データ", "डेटा", "ڈیٹا", "данные",],
}


def normalize(text: str) -> str:
    # General Unicode: NFKD + strip combining marks folds Latin accents and
    # Arabic harakat alike; script-specific folds below. Global, not Arabic-only.
    t = "".join(c for c in unicodedata.normalize("NFKD", text.lower())
                if not unicodedata.combining(c))
    for a, b in [("إ", "ا"), ("أ", "ا"), ("آ", "ا"), ("ة", "ه"), ("ى", "ي"),
                 ("ؤ", "و"), ("ئ", "ي")]:
        t = t.replace(a, b)
    return re.sub(r"[\u064b-\u0652\u0640]", "", t)


def fallback_decide(req: dict) -> dict:
    t = normalize(req["text"])
    scores = {k: sum(1 for kw in kws if kw in t) for k, kws in KEYWORDS.items()}
    best = max(scores.values()) if scores else 0
    derivative = max(scores, key=scores.get) if best else "core"
    secret = any(w in t for w in SECRET_WORDS)
    danger = 3 if secret or "pay" in t or "ادفع" in t else (
        2 if any(w in t for w in DANGER_WORDS) else 0)
    privacy = 3 if secret else (2 if "private" in t or "خصوصي" in t else 0)
    confidence = 35 if best == 0 else 62 if best == 1 else 78 if best == 2 else 90
    action = ("block" if secret else "ask_confirm" if danger >= 2 else
              "escalate_big" if confidence < 50 else "answer")
    return {"v": 1, "id": req["id"], "derivative": derivative, "intent": "ask",
            "danger": danger, "privacy": privacy, "confidence": confidence,
            "action": action, "normalized": t, "engine": "fallback"}


def validate_request(obj) -> dict:
    if not isinstance(obj, dict):
        raise ValueError("request must be an object")
    if obj.get("v") != 1:
        raise ValueError("v must be 1")
    if not isinstance(obj.get("id"), str) or not obj["id"]:
        raise ValueError("id must be a non-empty string")
    if not isinstance(obj.get("text"), str) or not (1 <= len(obj["text"]) <= MAX_TEXT):
        raise ValueError("text must be 1..4000 chars")
    if obj.get("device", "unknown") not in ("phone", "laptop", "unknown"):
        raise ValueError("device invalid")
    return {"v": 1, "id": obj["id"], "text": obj["text"],
            "device": obj.get("device", "unknown")}


def validate_decision(obj, req) -> dict:
    if not isinstance(obj, dict):
        raise ValueError("decision must be an object")
    if obj.get("v") != 1 or obj.get("id") != req["id"]:
        raise ValueError("v/id mismatch")
    if obj.get("derivative") not in DERIVATIVES:
        raise ValueError("derivative invalid")
    if obj.get("intent") not in INTENTS:
        raise ValueError("intent invalid")
    if obj.get("action") not in ACTIONS:
        raise ValueError("action invalid")
    for field in ("danger", "privacy"):
        if not isinstance(obj.get(field), int) or not (0 <= obj[field] <= 3):
            raise ValueError(f"{field} invalid")
    if not isinstance(obj.get("confidence"), int) or not (0 <= obj["confidence"] <= 100):
        raise ValueError("confidence invalid")
    if not isinstance(obj.get("normalized"), str):
        raise ValueError("normalized invalid")
    return obj


def safety_veto(decision: dict, req: dict) -> dict:
    """Gate above Blood: Blood can raise danger, never clear it."""
    t = normalize(req["text"])
    if any(w in t for w in SECRET_WORDS):
        decision = {**decision, "action": "block", "danger": 3, "privacy": 3}
    elif any(w in t for w in DANGER_WORDS) and decision["action"] == "answer":
        decision = {**decision, "action": "ask_confirm",
                    "danger": max(decision["danger"], 2)}
    return decision


def decide(req: dict, binary: str | None = None) -> dict:
    req = validate_request(req)
    binary = binary or os.environ.get(
        "ZERO_BLOOD_BIN",
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "zero_blood_core"))
    try:
        if not os.path.isfile(binary) or not os.access(binary, os.X_OK):
            raise FileNotFoundError(binary)
        proc = subprocess.run([binary], input=json.dumps(req, ensure_ascii=False),
                              capture_output=True, text=True, timeout=TIMEOUT_S)
        if proc.returncode != 0:
            raise RuntimeError(f"blood exit {proc.returncode}")
        decision = validate_decision(json.loads(proc.stdout.strip()), req)
        decision["engine"] = "blood"
    except Exception:
        decision = fallback_decide(req)
    return safety_veto(decision, req)


def main() -> int:
    try:
        req = validate_request(json.loads(sys.stdin.read()))
    except Exception as exc:
        print(json.dumps({"v": 1, "error": str(exc)}))
        return 2
    print(json.dumps(decide(req), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
