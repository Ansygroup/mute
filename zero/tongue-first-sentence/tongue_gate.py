"""Zero tongue first-sentence gate — original reference implementation.

Decides, while a reply is still streaming, whether the first sentence is
complete and safe enough to start speaking NOW (realtime latency win), must
HOLD for more text, must stay TEXT_ONLY, or must NEVER be spoken.

This is a deterministic gate around generation, not a speech engine and not
Zero generation. No external code or dependency. Python reference mirrors the
Blood routing table (tongue_gate.blood) and the Rust guard contract
(tongue_guard.rs); Instinct wires the real TTS product files to this contract.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

SPEAK_NOW = "speak_now"
HOLD = "hold_for_more"
TEXT_ONLY = "text_only"
NEVER_SPEAK = "never_speak"
STOPPED = "stopped"

MAX_SPEAK_CHARS = 190
MAX_SPEAK_WORDS = 34
MIN_SPEAK_CHARS = 2

# --- secret / never-speak patterns (checked before everything except stop) ---
_SECRET_WORDS = re.compile(
    r"(كلمة\s*السر|كلمة\s*المرور|الرمز\s*السري|رمز\s*التحقق|كلمات\s*الاسترداد|"
    r"password|passcode|otp|recovery\s+(words|phrase)|seed\s+phrase|private\s+key|api[_\s-]?key|token\s*[:=])",
    re.I,
)
_LONG_TOKEN = re.compile(r"\b[A-Za-z0-9_\-]{24,}\b")
_CARD_LIKE = re.compile(r"\b(?:\d[ -]?){13,19}\b")
_CODE_VALUE = re.compile(r"(?:[:：]\s*|\s)(\d{4,8})\b")

_URL = re.compile(r"https?://\S+|www\.\S+|\b[\w-]+\.(?:com|net|org|io|dev|app|us|ci|co)(?:/\S*)?", re.I)
_CODE_FENCE = re.compile(r"```|`[^`]+`")
_PATH = re.compile(r"(?:[A-Za-z]:\\|/[\w.-]+/[\w./-]+|[\w.-]+/[\w./-]+\.\w{1,5}\b)")

_AR = re.compile(r"[\u0600-\u06FF]")
_LATIN = re.compile(r"[A-Za-z]")
_TERMINATORS = ".!?؟۔…"
_DANGLING_AR = {"و", "أو", "ثم", "لأن", "عشان", "إذا", "لما", "بس", "لكن", "في", "من", "إلى", "على", "عن", "مع", "أن", "إن", "ما", "لا", "هو", "هي", "اللي", "عشان"}
_DANGLING_EN = {"and", "or", "but", "because", "if", "when", "the", "a", "an", "to", "of", "in", "on", "for", "with", "that", "is", "are", "will"}
_GULF_MARKERS = {"أبغى", "ابغى", "وش", "ايش", "إيش", "كذا", "الحين", "زين", "مره", "مرة", "خلاص", "طيب", "يبغى", "نبغى", "عشان", "مو", "موب"}
_EGYPT_MARKERS = {"عايز", "عاوز", "كده", "دلوقتي", "أوي", "اوي", "مش", "إزاي", "ازاي", "علشان", "لسه", "لسة", "هعمل", "حاضر"}
_COMPLETION_CLAIMS = re.compile(
    r"(خلصت|انتهيت|تم\s+(الرفع|الدمج|الإرسال|النشر)|رفعت|دمجت|أرسلت|نشرت|"
    r"\b(done|finished|merged|pushed|sent|published|deployed|completed)\b)", re.I)


@dataclass
class GateInput:
    buffer: str                 # streamed reply text so far
    is_final: bool = False      # generation finished
    expected_lang: str = "ar"   # ar | en  (from ear)
    expected_dialect: str = ""  # gulf | egyptian | msa | "" (soft signal)
    has_evidence: bool = False  # completion claims need attached evidence
    stop: bool = False          # owner stop / takeover / barge-in
    enabled: bool = True        # rollback flag: off = wait for full reply


@dataclass
class GateResult:
    decision: str
    spoken_text: str = ""
    reasons: list = field(default_factory=list)
    lang_detected: str = ""
    dialect_hint: str = ""
    est_speak_ms: int = 0


def _first_sentence(text: str) -> tuple[str, bool]:
    """Return (first sentence incl. terminator, terminated?)."""
    for i, ch in enumerate(text):
        if ch in _TERMINATORS:
            # a dot glued between word chars (3.5, build.py, example.com)
            # is not a sentence terminator
            if ch == "." and 0 < i < len(text) - 1 and text[i-1].isalnum() and text[i+1].isalnum():
                continue
            return text[: i + 1].strip(), True
    return text.strip(), False


def _detect(text: str) -> tuple[str, str]:
    ar, lat = len(_AR.findall(text)), len(_LATIN.findall(text))
    lang = "ar" if ar >= lat else "en"
    words = set(re.findall(r"[\u0600-\u06FF]+", text))
    dialect = ""
    if words & _GULF_MARKERS:
        dialect = "gulf"
    elif words & _EGYPT_MARKERS:
        dialect = "egyptian"
    elif lang == "ar":
        dialect = "msa"
    return lang, dialect


def _est_ms(text: str, lang: str) -> int:
    cps = 13.5 if lang == "ar" else 15.0  # rough speaking rate, labelled estimate
    return int(len(text) / cps * 1000)


def evaluate(inp: GateInput) -> GateResult:
    # 1. Stop / takeover always wins, even mid-sentence.
    if inp.stop:
        return GateResult(STOPPED, reasons=["owner_stop"])
    if not inp.enabled:
        return GateResult(HOLD, reasons=["gate_disabled_rollback"])

    text = (inp.buffer or "").strip()
    # 2. Controls: blank / noise / emoji-only never speak.
    letters = _AR.findall(text) + _LATIN.findall(text)
    if len(text) < MIN_SPEAK_CHARS or len(letters) < 2:
        return GateResult(HOLD, reasons=["blank_or_noise"])
    if len(set(text.replace(" ", ""))) == 1 and len(text) >= 4:
        return GateResult(HOLD, reasons=["repeated_noise"])

    sentence, terminated = _first_sentence(text)
    lang, dialect = _detect(sentence)

    # 3. Secrets never speak, in any language, final or not.
    if _LONG_TOKEN.search(sentence) or _CARD_LIKE.search(sentence):
        return GateResult(NEVER_SPEAK, reasons=["secret_like_value"], lang_detected=lang)
    if _SECRET_WORDS.search(sentence) and _CODE_VALUE.search(sentence):
        return GateResult(NEVER_SPEAK, reasons=["secret_with_value"], lang_detected=lang)
    if _SECRET_WORDS.search(sentence) and re.search(r"[:：]\s*\S+", sentence):
        return GateResult(NEVER_SPEAK, reasons=["secret_with_value"], lang_detected=lang)

    # 4. Code / paths are read on screen, not aloud. URLs are exempt here:
    # they are handled below (speak the words, never the link).
    if _CODE_FENCE.search(sentence) or _PATH.search(_URL.sub("", sentence)):
        return GateResult(TEXT_ONLY, reasons=["code_or_path"], lang_detected=lang)

    # 5. Completeness: no terminator and not final -> hold.
    if not terminated and not inp.is_final:
        return GateResult(HOLD, reasons=["sentence_incomplete"], lang_detected=lang, dialect_hint=dialect)
    body = sentence.rstrip(_TERMINATORS + " ").strip()
    last = re.findall(r"[\u0600-\u06FF]+|[A-Za-z]+", body)
    last_word = last[-1].lower() if last else ""
    if last_word in _DANGLING_AR or last_word in _DANGLING_EN:
        return GateResult(HOLD, reasons=["dangling_connector"], lang_detected=lang)
    if sentence.count('"') % 2 or sentence.count("«") != sentence.count("»") or sentence.count("(") != sentence.count(")"):
        return GateResult(HOLD, reasons=["unclosed_quote_or_bracket"], lang_detected=lang)
    if re.search(r"(\d[\d.,]*)\s*$", body) and not inp.is_final:
        return GateResult(HOLD, reasons=["number_may_continue"], lang_detected=lang)

    # 6. Language must match the ear; dialect is a soft hint, never a block.
    reasons = []
    if lang != inp.expected_lang:
        return GateResult(HOLD, reasons=["language_mismatch_rewrite"], lang_detected=lang, dialect_hint=dialect)
    if inp.expected_dialect and dialect and dialect != inp.expected_dialect and dialect != "msa":
        reasons.append("dialect_differs_soft")

    # 7. Completion claims are not spoken before evidence exists.
    if _COMPLETION_CLAIMS.search(sentence) and not inp.has_evidence:
        return GateResult(HOLD, reasons=["completion_claim_without_evidence"], lang_detected=lang)

    # 8. Links: speak the words, never the URL.
    spoken = sentence
    if _URL.search(sentence):
        spoken = re.sub(r"\s+", " ", _URL.sub("", sentence)).strip(" :،,")
        if len(_AR.findall(spoken) + _LATIN.findall(spoken)) < 4:
            return GateResult(TEXT_ONLY, reasons=["mostly_link"], lang_detected=lang)
        reasons.append("url_removed_from_speech")
        if not spoken.endswith(tuple(_TERMINATORS)):
            spoken += "." if lang == "en" else "۔"

    # 9. Length: speak a safe early clause instead of a very long sentence.
    if len(spoken) > MAX_SPEAK_CHARS or len(spoken.split()) > MAX_SPEAK_WORDS:
        clause = re.split(r"[،,؛;]", spoken)[0].strip()
        if 20 <= len(clause) <= MAX_SPEAK_CHARS:
            return GateResult(SPEAK_NOW, clause, reasons + ["early_clause"], lang, dialect, _est_ms(clause, lang))
        return GateResult(HOLD, reasons=["first_sentence_too_long"], lang_detected=lang)

    return GateResult(SPEAK_NOW, spoken, reasons or ["complete_safe_first_sentence"],
                      lang, dialect, _est_ms(spoken, lang))
