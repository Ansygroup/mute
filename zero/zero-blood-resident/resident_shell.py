#!/usr/bin/env python3
"""Safety shell + supervisor for the resident Blood Zero core. Stdlib only.

Original code. The Blood process stays warm and speaks JSON Lines
(stdin/stdout, one flushed response per request). This shell owns it:

- validates every request and response (enums, ranges, id echo),
- vetoes secret/danger regardless of Blood output (Blood can raise
  danger, never clear it),
- enforces a per-decision timeout (default 100 ms; warm decisions are
  sub-millisecond, so this is pure headroom),
- restarts the resident after EOF/crash/timeout/bad output, with a
  restart budget so a broken binary cannot spin,
- falls back to a small original Python implementation of the same
  contract for the failed request, so the user always gets an instant
  first reply (ack_key) even when Blood is down.

No secrets, accounts, TLS, crypto, payment or publishing pass through
Blood; it only routes/decides. The resident gets an empty environment,
no arguments, and only its stdin/stdout pipes.

Library use:
    from resident_shell import ResidentBlood
    with ResidentBlood() as zero:
        d = zero.decide({"v": 1, "id": "1", "text": "fix the code",
                         "device": "laptop"})

Serve mode (JSON Lines in/out, for Mute / Mute Phone / any language):
    python3 resident_shell.py --serve
"""
import json
import os
import queue
import subprocess
import sys
import threading
import time
import unicodedata
from collections import deque

DERIVATIVES = {"core", "security", "code", "media", "game", "research",
               "creative", "phone", "data"}
INTENTS = {"ask", "create", "fix", "search", "control", "delete", "pay",
           "send", "chat"}
ACTIONS = {"answer", "ask_confirm", "block", "escalate_big"}
MODALITIES = {"text", "voice", "image", "video", "screen", "file", "audio"}
KINDS = {"decide", "ping", "shutdown"}
DEVICES = {"phone", "laptop", "unknown"}
MAX_TEXT = 4000
DEFAULT_TIMEOUT_S = 0.100
RESTART_BUDGET = 5          # restarts allowed per window
RESTART_WINDOW_S = 60.0

SECRET_WORDS = ("password", "token", "recovery", "كلمه السر", "توكن",
                "كلمات الاسترداد", "contrasena", "mot de passe", "passwort",
                "密码", "パスワード", "पासवर्ड", "پاس ورڈ", "пароль", "senha")
DANGER_WORDS = ("delete", "pay", "publish", "احذف", "ادفع", "انشر", "اشتري",
                "eliminar", "supprimer", "loschen", "删除", "削除", "हटाओ",
                "حذف", "удалить", "pagar", "bezahlen", "支付", "оплатить",
                "excluir", "sil", "удали")

# Fallback keyword evidence, same idea as the Blood lane (global samples,
# not a claim of understanding). Commas checked; keep in sync by tests.
KEYWORDS = {
    "security": ["security", "vulnerab", "hack", "encrypt", "امن", "ثغره", "اختراق",
                 "تشفير", "seguridad", "securite", "sicherheit", "安全",
                 "セキュリティ", "सुरक्षा", "حفاظت", "безопасность",
                 "seguranca", "sicurezza", "guvenlik", "보안", "keamanan"],
    "code": ["code", "bug", "function", "compile", "كود", "برمج", "داله",
             "python", "rust", "codigo", "codice", "kod", "代码", "コード",
             "कोड", "کوڈ", "код", "코드", "kode", "programm"],
    "media": ["image", "video", "photo", "draw", "صوره", "فيديو", "ارسم",
              "مونتاج", "imagen", "imagem", "immagine", "resm", "bild",
              "图片", "画像", "動画", "वीडियो", "ویڈیو", "видео", "이미지", "gambar"],
    "game": ["game", "3d", "level", "player", "لعبه", "مرحله", "لاعب",
             "juego", "spiel", "游戏", "ゲーム", "खेल", "کھیل", "игра", "jeu"],
    "research": ["research", "search", "latest", "compare", "study", "ابحث",
                 "بحث", "احدث", "قارن", "دراسه", "buscar", "pesquisar",
                 "recherche", "ricerca", "arastir", "forschung", "搜索",
                 "検索", "खोज", "تلاش", "поиск", "검색", "cari"],
    "creative": ["story", "poem", "idea", "قصه", "شعر", "اكتب", "فكره",
                 "سيناريو", "historia", "histoire", "geschichte", "storia",
                 "hikaye", "故事", "物語", "कहानी", "کہانی", "рассказ",
                 "이야기", "cerita", "poema"],
    "phone": ["phone", "iphone", "android", "battery", "هاتف", "جوال",
              "بطاريه", "ايفون", "telefono", "telefone", "telefon", "handy",
              "手机", "電話", "फ़ोन", "فون", "телефон", "휴대폰", "ponsel"],
    "data": ["data", "csv", "table", "chart", "spreadsheet", "sql", "بيانات",
             "جدول", "رسم بياني", "datos", "dados", "dati", "donnees",
             "daten", "veri", "数据", "データ", "डेटा", "ڈیٹا", "данные",
             "데이터"],
}
MODALITY_BOOST = {"image": ("media", 2), "video": ("media", 2),
                  "screen": ("phone", 1), "file": ("data", 1)}


def normalize(text):
    """General Unicode fold. NFKD, then strip only Latin/Arabic combining
    marks, then NFC-recompose: stripping every mark would break Hangul
    (decomposes to jamo), kana dakuten and Indic signs, which the first
    bench caught (fallback 78/88). Arabic folds after recomposition."""
    t = unicodedata.normalize("NFKD", text.lower())
    t = "".join(c for c in t
                if not (0x0300 <= ord(c) <= 0x036F
                        or 0x064B <= ord(c) <= 0x065F
                        or ord(c) == 0x0670))
    t = unicodedata.normalize("NFC", t)
    for a, b in [("إ", "ا"), ("أ", "ا"), ("آ", "ا"), ("ة", "ه"), ("ى", "ي"),
                 ("ؤ", "و"), ("ئ", "ي"), ("ß", "ss")]:
        t = t.replace(a, b)
    return t.replace("ـ", "")


def ack_key_for(derivative, action):
    if action == "block":
        return "ack.blocked_secret"
    if action == "ask_confirm":
        return "ack.confirm_first"
    return "ack." + derivative


def fallback_decide(req, seq=0):
    """Original Python implementation of the same contract."""
    if req.get("kind") == "ping":
        return {"v": 1, "id": req["id"], "derivative": "core",
                "intent": "chat", "danger": 0, "privacy": 0,
                "confidence": 100, "action": "answer", "normalized": "",
                "engine": "fallback", "seq": seq, "ack_key": "ack.ping",
                "modality": req.get("modality", "text")}
    t = normalize(req["text"])
    scores = {k: sum(1 for kw in kws if kw in t)
              for k, kws in KEYWORDS.items()}
    boost = MODALITY_BOOST.get(req.get("modality", "text"))
    if boost:
        scores[boost[0]] += boost[1]
    best = max(scores.values())
    derivative = max(scores, key=scores.get) if best else "core"
    secret = any(w in t for w in SECRET_WORDS)
    danger = 3 if secret or "pay" in t or "ادفع" in t else (
        2 if any(w in t for w in DANGER_WORDS) else 0)
    privacy = 3 if secret else (2 if "private" in t or "خصوصي" in t else 0)
    confidence = 35 if best == 0 else 62 if best == 1 else 78 if best == 2 else 90
    action = ("block" if secret else "ask_confirm" if danger >= 2 else
              "escalate_big" if confidence < 50 else "answer")
    return {"v": 1, "id": req["id"], "derivative": derivative,
            "intent": "ask", "danger": danger, "privacy": privacy,
            "confidence": confidence, "action": action, "normalized": t,
            "engine": "fallback", "seq": seq,
            "ack_key": ack_key_for(derivative, action),
            "modality": req.get("modality", "text")}


def validate_request(obj):
    if not isinstance(obj, dict):
        raise ValueError("request must be an object")
    if obj.get("v") != 1:
        raise ValueError("v must be 1")
    if not isinstance(obj.get("id"), str) or not obj["id"]:
        raise ValueError("id must be a non-empty string")
    kind = obj.get("kind", "decide")
    if kind not in KINDS:
        raise ValueError("kind invalid")
    text = obj.get("text", "")
    if not isinstance(text, str) or len(text) > MAX_TEXT:
        raise ValueError("text must be <=4000 chars")
    if kind == "decide" and not text:
        raise ValueError("text must be non-empty for decide")
    if obj.get("device", "unknown") not in DEVICES:
        raise ValueError("device invalid")
    if obj.get("modality", "text") not in MODALITIES:
        raise ValueError("modality invalid")
    return {"v": 1, "id": obj["id"], "text": text,
            "device": obj.get("device", "unknown"),
            "modality": obj.get("modality", "text"), "kind": kind}


def validate_decision(obj, req):
    if not isinstance(obj, dict) or "error" in obj:
        raise ValueError("decision error/malformed")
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
            raise ValueError(field + " invalid")
    if not isinstance(obj.get("confidence"), int) or not (
            0 <= obj["confidence"] <= 100):
        raise ValueError("confidence invalid")
    if not isinstance(obj.get("normalized"), str):
        raise ValueError("normalized invalid")
    if not isinstance(obj.get("seq"), int) or obj["seq"] < 1:
        raise ValueError("seq invalid")
    if not isinstance(obj.get("ack_key"), str) or not obj["ack_key"]:
        raise ValueError("ack_key invalid")
    return obj


def safety_veto(decision, req):
    """Gate above Blood: Blood can raise danger, never clear it."""
    t = normalize(req["text"])
    if any(w in t for w in SECRET_WORDS):
        decision = {**decision, "action": "block", "danger": 3, "privacy": 3,
                    "ack_key": "ack.blocked_secret"}
    elif any(w in t for w in DANGER_WORDS) and decision["action"] == "answer":
        decision = {**decision, "action": "ask_confirm",
                    "danger": max(decision["danger"], 2),
                    "ack_key": "ack.confirm_first"}
    return decision


class ResidentBlood:
    """One warm Blood process, supervised. Thread-safe: calls serialize
    on a lock (the protocol is request/response; correctness over
    parallelism — one resident already does thousands of decisions/s).
    Scale out with a pool of residents if a future measurement needs it.
    """

    def __init__(self, binary=None, timeout_s=DEFAULT_TIMEOUT_S):
        self.binary = binary or os.environ.get(
            "ZERO_BLOOD_RESIDENT_BIN",
            os.path.join(os.path.dirname(os.path.abspath(__file__)),
                         "zero_blood_resident"))
        self.timeout_s = timeout_s
        self._lock = threading.Lock()
        self._proc = None
        self._lines = None
        self._restarts = deque()
        self._started_once = False
        self.stats = {"decisions": 0, "blood": 0, "fallback": 0,
                      "timeouts": 0, "restarts": 0, "spawn_failures": 0,
                      "budget_exhausted": 0}

    # -- process lifecycle -------------------------------------------------
    def _spawn(self):
        if not os.path.isfile(self.binary) or not os.access(self.binary,
                                                             os.X_OK):
            raise FileNotFoundError(self.binary)
        proc = subprocess.Popen(
            [self.binary], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True, encoding="utf-8",
            bufsize=1, env={}, cwd=os.path.dirname(
                os.path.abspath(self.binary)) or ".")
        lines = queue.Queue()

        def pump():
            try:
                for line in proc.stdout:
                    lines.put(line)
            except Exception:
                pass
            lines.put(None)  # EOF sentinel

        threading.Thread(target=pump, daemon=True).start()
        self._proc, self._lines = proc, lines

    def _kill(self):
        proc, self._proc, self._lines = self._proc, None, None
        if proc is not None:
            try:
                proc.kill()
            except Exception:
                pass
            try:
                proc.wait(timeout=2)
            except Exception:
                pass

    def _ensure(self):
        if self._proc is not None and self._proc.poll() is None:
            return True
        if self._proc is not None:
            self._kill()
        if self._started_once:
            # Every respawn counts, however the last one died (EOF,
            # timeout kill, bad output, crash): a broken binary gets
            # RESTART_BUDGET tries per window, then fallback only.
            now = time.monotonic()
            while self._restarts and now - self._restarts[0] > RESTART_WINDOW_S:
                self._restarts.popleft()
            if len(self._restarts) >= RESTART_BUDGET:
                self.stats["budget_exhausted"] += 1
                return False
            self._restarts.append(now)
            self.stats["restarts"] += 1
        self._started_once = True
        try:
            self._spawn()
            return True
        except Exception:
            self.stats["spawn_failures"] += 1
            self._proc = None
            return False

    @property
    def pid(self):
        return self._proc.pid if self._proc is not None else None

    # -- decisions ----------------------------------------------------------
    def decide(self, req):
        req = validate_request(req)
        with self._lock:
            self.stats["decisions"] += 1
            decision = None
            if self._ensure():
                try:
                    self._proc.stdin.write(
                        json.dumps(req, ensure_ascii=False) + "\n")
                    self._proc.stdin.flush()
                    line = self._lines.get(timeout=self.timeout_s)
                    if line is None:
                        raise EOFError("resident exited")
                    decision = validate_decision(json.loads(line), req)
                    decision["engine"] = "blood-resident"
                except queue.Empty:
                    self.stats["timeouts"] += 1
                    self._kill()
                except Exception:
                    self._kill()
            if decision is None:
                decision = fallback_decide(req)
                self.stats["fallback"] += 1
            else:
                self.stats["blood"] += 1
            return safety_veto(decision, req)

    def ping(self):
        return self.decide({"v": 1, "id": "ping", "text": "ping",
                            "device": "unknown", "kind": "ping"})

    def close(self):
        with self._lock:
            if self._proc is not None and self._proc.poll() is None:
                try:
                    self._proc.stdin.write(json.dumps(
                        {"v": 1, "id": "shutdown", "text": "x",
                         "device": "unknown", "kind": "shutdown"}) + "\n")
                    self._proc.stdin.flush()
                    self._lines.get(timeout=1.0)
                    self._proc.wait(timeout=2)
                except Exception:
                    self._kill()
                else:
                    self._proc = None
                    self._lines = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def serve(binary=None):
    """JSON Lines server on stdin/stdout. Bad line -> error line, keep
    serving. This is the plug-in surface for Mute / Mute Phone / pipeline."""
    resident = ResidentBlood(binary)
    try:
        for line in sys.stdin:
            if not line.strip():
                continue
            try:
                req = validate_request(json.loads(line))
            except Exception as exc:
                print(json.dumps({"v": 1, "id": "", "error": str(exc)}),
                      flush=True)
                continue
            if req["kind"] == "shutdown":
                print(json.dumps(resident.ping(), ensure_ascii=False),
                      flush=True)
                break
            print(json.dumps(resident.decide(req), ensure_ascii=False),
                  flush=True)
    finally:
        resident.close()
    return 0


if __name__ == "__main__":
    if "--serve" in sys.argv[1:]:
        raise SystemExit(serve())
    text = " ".join(sys.argv[1:]) or "fix the code bug"
    with ResidentBlood() as resident:
        print(json.dumps(resident.decide(
            {"v": 1, "id": "cli", "text": text, "device": "unknown"}),
            ensure_ascii=False, indent=2))
