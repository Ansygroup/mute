"""Original synthetic dictation pipeline for Zero (piece 3/7).

IMPORTANT HONESTY LABEL
-----------------------
This is NOT speech recognition. There is no microphone, no audio model and
no ASR here. Synthetic frames carry an embedded ``token`` hint, and the
"partial / final transcript" is a deterministic stand-in decoder that maps
those hints through a small original vocabulary table. It exists to measure
the *pipeline shape* around a future real ASR: voice-activity-like chunking,
instant acknowledgement, partials, endpointing, barge-in interrupt /
redirect, and global language-tag handling.

Replace ``decode_tokens`` (and the frame source) with a real streaming ASR
and the event contract below is what Zero / Mute / Mute Phone consume.

Stdlib only. No copied code, assets or text. Synthetic data only.
"""

from __future__ import annotations

import re
import time
from functools import lru_cache
from dataclasses import dataclass, field

FRAME_MS = 20  # one synthetic frame = 20 ms of timeline

# --------------------------------------------------------------------------
# Global language-tag handling (BCP-47-shaped, deliberately small)
# --------------------------------------------------------------------------

_RTL_PRIMARIES = {"ar", "he", "fa", "ur", "ps", "sd", "ug", "yi"}
_TAG_ALIASES = {
    "iw": "he",          # legacy Hebrew
    "in": "id",          # legacy Indonesian
    "ji": "yi",          # legacy Yiddish
    "zh-cn": "zh-Hans-CN",
    "zh-sg": "zh-Hans-SG",
    "zh-tw": "zh-Hant-TW",
    "zh-hk": "zh-Hant-HK",
    "zh-mo": "zh-Hant-MO",
}
_PRIMARY_RE = re.compile(r"^[a-z]{2,3}$")


@dataclass(frozen=True)
class LangTag:
    raw: str
    canonical: str          # e.g. "ar-EG", "zh-Hans-CN", "und"
    primary: str            # e.g. "ar"
    script: str | None      # e.g. "Hans"
    region: str | None      # e.g. "EG"
    rtl: bool
    fallback_chain: tuple[str, ...]  # most specific -> "und"


@lru_cache(maxsize=512)
def normalize_lang(tag: str | None) -> LangTag:
    """Normalize a language tag; never raises, unknown input -> 'und'."""
    raw = (tag or "").strip()
    cleaned = raw.replace("_", "-").strip("-")
    lowered = cleaned.lower()
    if lowered in _TAG_ALIASES:
        cleaned = _TAG_ALIASES[lowered]
    parts = [p for p in cleaned.split("-") if p]
    if not parts or not _PRIMARY_RE.match(parts[0].lower()):
        return LangTag(raw, "und", "und", None, None, False, ("und",))
    primary = parts[0].lower()
    if primary in _TAG_ALIASES and len(parts) == 1:
        primary = _TAG_ALIASES[primary]
    script: str | None = None
    region: str | None = None
    for part in parts[1:]:
        if script is None and len(part) == 4 and part.isalpha():
            script = part.title()
        elif region is None and ((len(part) == 2 and part.isalpha())
                                 or (len(part) == 3 and part.isdigit())):
            region = part.upper()
        # extra subtags (variants/extensions) are dropped, not fatal
    canonical_parts = [primary]
    if script:
        canonical_parts.append(script)
    if region:
        canonical_parts.append(region)
    canonical = "-".join(canonical_parts)
    chain: list[str] = [canonical]
    if script and region:
        chain.append(f"{primary}-{script}")
    if primary != canonical:
        chain.append(primary)
    chain.append("und")
    # de-duplicate, keep order
    seen: list[str] = []
    for item in chain:
        if item not in seen:
            seen.append(item)
    return LangTag(raw, canonical, primary, script, region,
                   primary in _RTL_PRIMARIES, tuple(seen))


# --------------------------------------------------------------------------
# Stand-in decoder vocabulary (original selection of common words)
# Token ids are semantic slots; the same id renders per language. This is a
# placeholder for ASR output tokens, NOT translation and NOT recognition.
# --------------------------------------------------------------------------

REDIRECT_TOKEN = 99

_VOCAB: dict[str, list[str]] = {
    "en": ["open", "the", "project", "now", "stop", "send", "message",
           "tomorrow", "please", "show", "settings", "save"],
    "ar": ["افتح", "ال", "مشروع", "الآن", "توقف", "أرسل", "رسالة",
           "غداً", "من فضلك", "اعرض", "الإعدادات", "احفظ"],
    "es": ["abre", "el", "proyecto", "ahora", "para", "envía", "mensaje",
           "mañana", "por favor", "muestra", "ajustes", "guarda"],
    "fr": ["ouvre", "le", "projet", "maintenant", "arrête", "envoie",
           "message", "demain", "s'il te plaît", "affiche", "réglages",
           "enregistre"],
    "de": ["öffne", "das", "Projekt", "jetzt", "stopp", "sende",
           "Nachricht", "morgen", "bitte", "zeige", "Einstellungen",
           "speichern"],
    "pt": ["abre", "o", "projeto", "agora", "para", "envia", "mensagem",
           "amanhã", "por favor", "mostra", "definições", "guarda"],
    "hi": ["खोलो", "यह", "परियोजना", "अभी", "रुको", "भेजो", "संदेश",
           "कल", "कृपया", "दिखाओ", "सेटिंग्स", "सहेजो"],
    "ja": ["開いて", "その", "プロジェクト", "今", "止めて", "送って",
           "メッセージ", "明日", "お願い", "見せて", "設定", "保存"],
    "zh": ["打开", "这个", "项目", "现在", "停止", "发送", "消息",
           "明天", "请", "显示", "设置", "保存"],
    "ru": ["открой", "этот", "проект", "сейчас", "стоп", "отправь",
           "сообщение", "завтра", "пожалуйста", "покажи", "настройки",
           "сохрани"],
    "tr": ["aç", "şu", "projeyi", "şimdi", "dur", "gönder", "mesaj",
           "yarın", "lütfen", "göster", "ayarlar", "kaydet"],
    "id": ["buka", "itu", "proyek", "sekarang", "berhenti", "kirim",
           "pesan", "besok", "tolong", "tampilkan", "pengaturan", "simpan"],
    "ur": ["کھولو", "یہ", "منصوبہ", "ابھی", "رکو", "بھیجو", "پیغام",
           "کل", "براہ کرم", "دکھاؤ", "ترتیبات", "محفوظ کرو"],
    "ko": ["열어", "그", "프로젝트", "지금", "멈춰", "보내", "메시지",
           "내일", "부탁해", "보여줘", "설정", "저장"],
}
_NO_SPACE_PRIMARIES = {"zh", "ja"}

_ACK: dict[str, str] = {
    "en": "Listening", "ar": "أسمعك", "es": "Te escucho",
    "fr": "Je t'écoute", "de": "Ich höre zu", "pt": "Estou ouvindo",
    "hi": "सुन रहा हूँ", "ja": "聞いています", "zh": "我在听",
    "ru": "Слушаю", "tr": "Dinliyorum", "id": "Saya mendengarkan",
    "ur": "سن رہا ہوں", "ko": "듣고 있어요",
}


def ack_phrase(lang: LangTag) -> str:
    for candidate in lang.fallback_chain:
        primary = candidate.split("-")[0]
        if primary in _ACK:
            return _ACK[primary]
    return _ACK["en"]


def decode_tokens(segments: list[tuple[int, str]]) -> str:
    """Stand-in decoder: (token_id, canonical_lang) -> text. NOT ASR."""
    pieces: list[str] = []
    prev_primary: str | None = None
    for token, canonical in segments:
        if token == REDIRECT_TOKEN:
            continue
        primary = canonical.split("-")[0]
        vocab = _VOCAB.get(primary)
        if vocab is not None and 0 <= token < len(vocab):
            word = vocab[token]
        else:
            word = f"[t{token}]"  # honest placeholder, never invented text
        if pieces and primary not in _NO_SPACE_PRIMARIES \
                and prev_primary not in _NO_SPACE_PRIMARIES:
            pieces.append(" ")
        pieces.append(word)
        prev_primary = primary
    return "".join(pieces)


# --------------------------------------------------------------------------
# Frames and events
# --------------------------------------------------------------------------

@dataclass(frozen=True)
class Frame:
    seq: int
    t_ms: int                 # synthetic timeline position (frame start)
    energy: float             # 0.0..1.0, the only signal VAD may use
    token: int | None = None  # embedded stand-in hint (speech frames only)
    lang: str = "und"         # raw language tag carried by the frame


@dataclass
class Event:
    kind: str                 # ack|partial|final|chunk|interrupt|redirect|
                              # language_switch|discarded
    utterance_id: int
    t_ms: int                 # synthetic timeline time of emission
    wall_ns: int              # perf_counter_ns at emission (processing)
    lang: str                 # canonical tag
    text: str = ""
    detail: dict = field(default_factory=dict)


# --------------------------------------------------------------------------
# Pipeline
# --------------------------------------------------------------------------

class DictationPipeline:
    """VAD-like chunking -> instant ack -> partials -> final, with barge-in.

    Timing design (synthetic timeline, 20 ms frames):
      ack        after 2 consecutive above-threshold frames  (~20 ms mark)
      interrupt  after 4 sustained frames while assistant speaks
      partial    from 4 speech frames, then on each new token
      final      after 15 silence frames of hangover (300 ms endpoint)
      chunk      every 50 speech frames (1 s) and at final
    """

    def __init__(self, *, energy_threshold: float = 0.35,
                 onset_frames: int = 2, interrupt_frames: int = 4,
                 partial_min_speech: int = 4, hangover_frames: int = 15,
                 max_chunk_frames: int = 50) -> None:
        self.energy_threshold = energy_threshold
        self.onset_frames = onset_frames
        self.interrupt_frames = interrupt_frames
        self.partial_min_speech = partial_min_speech
        self.hangover_frames = hangover_frames
        self.max_chunk_frames = max_chunk_frames

        self.events: list[Event] = []
        self._next_utterance = 1
        self._utterance_id = 0
        self._in_speech = False
        self._candidate_frames = 0
        self._candidate_tokens: list[tuple[int, str]] = []
        self._candidate_lang = normalize_lang("und")
        self._candidate_start_t = 0
        self._candidate_start_wall = 0
        self._speech_frames = 0          # in current utterance
        self._chunk_frames = 0           # speech frames in open chunk
        self._chunk_id = 0
        self._utterance_chunked = 0
        self._silence_run = 0
        self._tokens: list[tuple[int, str]] = []
        self._lang = normalize_lang("und")
        self._langs_seen: list[str] = []
        self._ack_sent = False
        self._partial_token_count = 0
        self._onset_t = 0
        self._onset_wall = 0
        self._last_speech_t = 0

        self.assistant_speaking = False
        self._assistant_id: str | None = None
        self._interrupt_fired_for: int | None = None

        # accounting (chunk-loss denominator)
        self.total_frames = 0
        self.speech_candidate_frames = 0  # above-threshold frames fed
        self.silence_frames = 0
        self.chunked_frames = 0           # speech frames emitted in chunks
        self.rejected_frames = 0          # short/no-token bursts discarded
        self.tokens_fed = 0
        self.tokens_in_finals = 0
        self.tokens_discarded = 0

    # -- assistant (TTS) side ------------------------------------------------
    def set_assistant_speaking(self, speaking: bool,
                               assistant_id: str | None = None) -> None:
        self.assistant_speaking = speaking
        self._assistant_id = assistant_id if speaking else None

    # -- helpers -------------------------------------------------------------
    def _emit(self, kind: str, frame_t: int, text: str = "",
              detail: dict | None = None) -> Event:
        ev = Event(kind=kind, utterance_id=self._utterance_id, t_ms=frame_t,
                   wall_ns=time.perf_counter_ns(),
                   lang=self._lang.canonical, text=text,
                   detail=detail or {})
        self.events.append(ev)
        return ev

    def _begin_utterance(self, frame: Frame) -> list[Event]:
        out: list[Event] = []
        self._utterance_id = self._next_utterance
        self._next_utterance += 1
        self._in_speech = True
        self._speech_frames = self._candidate_frames
        self._chunk_frames = self._candidate_frames
        self._chunk_id = 0
        self._utterance_chunked = 0
        self._tokens = list(self._candidate_tokens)
        self._lang = self._candidate_lang
        self._langs_seen = [self._lang.canonical]
        self._onset_t = self._candidate_start_t
        self._onset_wall = self._candidate_start_wall
        self._silence_run = 0
        self._partial_token_count = 0
        self._candidate_frames = 0
        self._candidate_tokens = []
        # Instant ack: before any partial, as soon as onset is confirmed.
        self._ack_sent = True
        out.append(self._emit(
            "ack", frame.t_ms, text=ack_phrase(self._lang),
            detail={"synthetic_latency_ms": frame.t_ms - self._onset_t,
                    "onset_wall_ns": self._onset_wall,
                    "stand_in": True}))
        out.extend(self._maybe_interrupt(frame))
        out.extend(self._maybe_partial(frame))
        return out

    def _maybe_interrupt(self, frame: Frame) -> list[Event]:
        if not self.assistant_speaking or not self._in_speech:
            return []
        if self._speech_frames < self.interrupt_frames:
            return []
        if self._interrupt_fired_for == self._utterance_id:
            return []
        self._interrupt_fired_for = self._utterance_id
        cancelled = self._assistant_id
        self.set_assistant_speaking(False)
        has_redirect = any(t == REDIRECT_TOKEN for t, _ in self._tokens)
        kind = "redirect" if has_redirect else "interrupt"
        return [self._emit(
            kind, frame.t_ms,
            detail={"cancelled_assistant_id": cancelled,
                    "synthetic_latency_ms": frame.t_ms - self._onset_t,
                    "onset_wall_ns": self._onset_wall})]

    def _maybe_partial(self, frame: Frame) -> list[Event]:
        if self._speech_frames < self.partial_min_speech:
            return []
        real_tokens = [(t, l) for t, l in self._tokens
                       if t != REDIRECT_TOKEN]
        if not real_tokens or len(real_tokens) == self._partial_token_count:
            return []
        self._partial_token_count = len(real_tokens)
        return [self._emit(
            "partial", frame.t_ms, text=decode_tokens(self._tokens),
            detail={"synthetic_latency_ms": frame.t_ms - self._onset_t,
                    "onset_wall_ns": self._onset_wall,
                    "tokens": len(real_tokens),
                    "stand_in_not_asr": True})]

    def _close_chunk(self, frame_t: int) -> list[Event]:
        if self._chunk_frames == 0:
            return []
        self.chunked_frames += self._chunk_frames
        self._utterance_chunked += self._chunk_frames
        ev = self._emit("chunk", frame_t,
                        detail={"chunk_id": self._chunk_id,
                                "frames": self._chunk_frames,
                                "duration_ms": self._chunk_frames * FRAME_MS})
        self._chunk_id += 1
        self._chunk_frames = 0
        return [ev]

    def _finish_utterance(self, frame_t: int, *, forced: bool) -> list[Event]:
        out: list[Event] = []
        real_tokens = [(t, l) for t, l in self._tokens
                       if t != REDIRECT_TOKEN]
        if not real_tokens or self._speech_frames < self.partial_min_speech:
            # cough / click / noise burst: accounted, never transcribed
            self.rejected_frames += self._speech_frames - self._utterance_chunked
            self.tokens_discarded += len(self._tokens)
            out.append(self._emit(
                "discarded", frame_t,
                detail={"speech_frames": self._speech_frames,
                        "reason": "short_or_tokenless"}))
        else:
            out.extend(self._close_chunk(frame_t))
            self.tokens_in_finals += len(real_tokens)
            self.tokens_discarded += len(self._tokens) - len(real_tokens)
            out.append(self._emit(
                "final", frame_t, text=decode_tokens(self._tokens),
                detail={"endpoint_delay_ms": frame_t - self._last_speech_t,
                        "speech_frames": self._speech_frames,
                        "tokens": len(real_tokens),
                        "langs": list(self._langs_seen),
                        "forced": forced,
                        "stand_in_not_asr": True}))
        self._in_speech = False
        self._speech_frames = 0
        self._chunk_frames = 0
        self._tokens = []
        self._silence_run = 0
        self._ack_sent = False
        return out

    # -- explicit redirect (Zero router asks to abandon current dictation) ---
    def redirect(self, new_lang: str, t_ms: int) -> list[Event]:
        out: list[Event] = []
        if self._in_speech:
            self.rejected_frames += self._speech_frames - self._utterance_chunked
            self.tokens_discarded += len(self._tokens)
            self._in_speech = False
            self._speech_frames = 0
            self._chunk_frames = 0
            self._tokens = []
        if self._candidate_frames:
            self.rejected_frames += self._candidate_frames
            self.tokens_discarded += len(self._candidate_tokens)
            self._candidate_frames = 0
            self._candidate_tokens = []
        self._lang = normalize_lang(new_lang)
        out.append(self._emit("redirect", t_ms,
                              detail={"explicit": True,
                                      "new_lang": self._lang.canonical}))
        return out

    # -- main entry ----------------------------------------------------------
    def feed(self, frame: Frame) -> list[Event]:
        out: list[Event] = []
        self.total_frames += 1
        above = frame.energy >= self.energy_threshold
        frame_lang = normalize_lang(frame.lang)

        if above:
            self.speech_candidate_frames += 1
            if frame.token is not None:
                self.tokens_fed += 1
            if not self._in_speech:
                if self._candidate_frames == 0:
                    self._candidate_start_t = frame.t_ms
                    self._candidate_start_wall = time.perf_counter_ns()
                    self._candidate_lang = frame_lang
                self._candidate_frames += 1
                if frame.token is not None:
                    self._candidate_tokens.append(
                        (frame.token, frame_lang.canonical))
                if self._candidate_frames >= self.onset_frames:
                    self._last_speech_t = frame.t_ms
                    out.extend(self._begin_utterance(frame))
            else:
                self._silence_run = 0
                self._speech_frames += 1
                self._chunk_frames += 1
                self._last_speech_t = frame.t_ms
                if frame.token is not None:
                    if frame_lang.primary != self._lang.primary \
                            and frame_lang.primary != "und":
                        out.append(self._emit(
                            "language_switch", frame.t_ms,
                            detail={"from": self._lang.canonical,
                                    "to": frame_lang.canonical}))
                        self._lang = frame_lang
                        if frame_lang.canonical not in self._langs_seen:
                            self._langs_seen.append(frame_lang.canonical)
                    self._tokens.append((frame.token,
                                         frame_lang.canonical))
                if self._chunk_frames >= self.max_chunk_frames:
                    out.extend(self._close_chunk(frame.t_ms))
                out.extend(self._maybe_interrupt(frame))
                out.extend(self._maybe_partial(frame))
        else:
            self.silence_frames += 1
            if not self._in_speech and self._candidate_frames:
                # burst too short to confirm onset: rejected, accounted
                self.rejected_frames += self._candidate_frames
                self.tokens_discarded += len(self._candidate_tokens)
                self._candidate_frames = 0
                self._candidate_tokens = []
            elif self._in_speech:
                self._silence_run += 1
                if self._silence_run >= self.hangover_frames:
                    out.extend(self._finish_utterance(frame.t_ms,
                                                      forced=False))
        return out

    def flush(self, t_ms: int) -> list[Event]:
        out: list[Event] = []
        if self._in_speech:
            out.extend(self._finish_utterance(t_ms, forced=True))
        elif self._candidate_frames:
            self.rejected_frames += self._candidate_frames
            self.tokens_discarded += len(self._candidate_tokens)
            self._candidate_frames = 0
            self._candidate_tokens = []
        return out

    # -- accounting ------------------------------------------------------------
    def accounting(self) -> dict:
        open_frames = self._candidate_frames + (
            self._chunk_frames if self._in_speech else 0)
        # speech frames already closed into chunks this utterance are in
        # chunked_frames; the open remainder is _chunk_frames.
        accounted = self.chunked_frames + self.rejected_frames + open_frames
        lost = self.speech_candidate_frames - accounted
        return {
            "total_frames": self.total_frames,
            "speech_candidate_frames": self.speech_candidate_frames,
            "silence_frames": self.silence_frames,
            "chunked_frames": self.chunked_frames,
            "rejected_frames": self.rejected_frames,
            "open_frames": open_frames,
            "lost_speech_frames": lost,
            "chunk_loss_rate": (lost / self.speech_candidate_frames
                                if self.speech_candidate_frames else 0.0),
            "tokens_fed": self.tokens_fed,
            "tokens_in_finals": self.tokens_in_finals,
            "tokens_discarded": self.tokens_discarded,
        }
