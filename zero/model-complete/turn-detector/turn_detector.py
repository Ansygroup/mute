#!/usr/bin/env python3
"""
Zero turn detection / barge-in — original, synthetic, ideas-only prototype.
No copied code or text. No audio, no model, no network.
Frames and partial transcripts are invented numbers/strings for measurement
of the decision contract only. This does NOT measure real speech accuracy.
"""
from __future__ import annotations
from dataclasses import dataclass, field
from enum import Enum
import re, time

# ---------- Local loop contract ----------
class State(Enum):
    IDLE = "idle"; LISTENING = "listening"; THINKING = "thinking"
    SPEAKING = "speaking"; INTERRUPTED = "interrupted"

# Allowed transitions: (state, event) -> next state. Anything else is rejected,
# so a late TTS callback cannot resurrect a turn the user already interrupted.
TRANSITIONS = {
    (State.IDLE, "wake"): State.LISTENING,
    (State.LISTENING, "end_of_turn"): State.THINKING,
    (State.LISTENING, "timeout"): State.IDLE,
    (State.THINKING, "first_token"): State.SPEAKING,
    (State.THINKING, "barge_in"): State.LISTENING,
    (State.SPEAKING, "barge_in"): State.INTERRUPTED,
    (State.SPEAKING, "tts_done"): State.LISTENING,
    (State.INTERRUPTED, "tts_stopped"): State.LISTENING,
    (State.SPEAKING, "backchannel"): State.SPEAKING,   # keep talking
    (State.THINKING, "backchannel"): State.THINKING,
}

# Latency budgets are OUR design targets for the local loop, not measurements
# of any vendor and not a promise. Each stage must report its own elapsed ms;
# a stage over budget degrades (shorter reply / tree-only) instead of stalling.
BUDGET_MS = {"vad_frame": 5, "turn_decision": 10, "barge_stop_tts": 120,
             "first_audio_after_eot": 700, "ui_tree_shape": 5}

@dataclass
class Frame:
    t_ms: int                 # synthetic timestamp
    energy: float             # 0..1 synthetic loudness
    pitch_slope: float = 0.0  # synthetic: negative = falling (often final)
    partial: str = ""         # synthetic partial transcript so far

@dataclass
class Decision:
    kind: str                 # continue | end_of_turn | barge_in | backchannel
    score: float
    reasons: list = field(default_factory=list)

# ---------- VAD (energy gate with hangover, synthetic frames) ----------
class Vad:
    def __init__(self, on=0.18, off=0.10, hangover_ms=240):
        self.on, self.off, self.hangover_ms = on, off, hangover_ms
        self.active, self.last_voice_ms = False, -10**9
    def feed(self, f: Frame) -> bool:
        if not self.active and f.energy >= self.on:
            self.active, self.last_voice_ms = True, f.t_ms
        elif self.active and f.energy >= self.off:
            self.last_voice_ms = f.t_ms
        elif self.active and f.t_ms - self.last_voice_ms > self.hangover_ms:
            self.active = False
        return self.active
    def silence_ms(self, now_ms: int) -> int:
        return max(0, now_ms - self.last_voice_ms)

# ---------- End-of-turn prediction ----------
FILLERS = {"um", "uh", "er", "like", "يعني", "اممم"}
OPEN_ENDINGS = {"and", "or", "but", "because", "the", "a", "to", "of",
                "و", "أو", "لكن", "لأن", "في", "من"}
BACKCHANNELS = {"uh-huh", "mm-hm", "yeah", "yep", "okay", "right", "تمام", "أيوه", "صح"}

def _words(text: str) -> list[str]:
    return re.findall(r"[^\s,.!?؟،]+", text.lower())

def end_of_turn_score(silence_ms: int, partial: str, pitch_slope: float) -> Decision:
    """Score 0..1. Silence alone never ends a turn: a mid-sentence pause with
    an open ending ('...and') must wait longer than a finished question."""
    words = _words(partial)
    score, reasons = 0.0, []
    # Silence: saturating curve, capped so text can veto it.
    s = min(silence_ms, 1200) / 1200 * 0.55
    score += s; reasons.append(f"silence={silence_ms}ms:+{s:.2f}")
    if partial.strip().endswith(("?", "؟", ".", "!")):
        score += 0.25; reasons.append("terminal_punct:+0.25")
    if words and words[-1] in OPEN_ENDINGS:
        score -= 0.35; reasons.append(f"open_ending={words[-1]}:-0.35")
    if words and words[-1] in FILLERS:
        score -= 0.25; reasons.append(f"filler_end={words[-1]}:-0.25")
    if pitch_slope < -0.3:
        score += 0.12; reasons.append("falling_pitch:+0.12")
    elif pitch_slope > 0.3:
        score -= 0.10; reasons.append("rising_pitch:-0.10")
    if len(words) >= 3:
        score += 0.08; reasons.append("enough_words:+0.08")
    # Long-silence rule: partials often lack punctuation, so after 750 ms a
    # complete-looking clause (no open/filler ending) ends the turn anyway.
    # Trade-off: a user silently thinking mid-thought will be cut in on —
    # measured in the adversarial set, not hidden.
    if (silence_ms >= 750 and len(words) >= 3 and words[-1] not in OPEN_ENDINGS
            and words[-1] not in FILLERS):
        score = max(score, 0.70); reasons.append("long_silence_complete_clause")
    score = max(0.0, min(1.0, score))
    kind = "end_of_turn" if score >= 0.62 else "continue"
    return Decision(kind, round(score, 3), reasons)

# ---------- Barge-in vs backchannel (while Zero is speaking) ----------
def classify_overlap(voiced_ms: int, partial: str, energy: float) -> Decision:
    """Short, quiet, known acknowledgements = backchannel (do not stop TTS).
    Sustained or content-bearing speech = barge-in (stop TTS, keep the words).
    The partial transcript is never discarded either way."""
    words = _words(partial)
    text = partial.strip().lower().strip(".!")
    if words and words[0] in {"stop", "wait", "وقف", "استنى"} and voiced_ms >= 200:
        return Decision("barge_in", 0.95, [f"urgent_word={words[0]}"])
    if text in BACKCHANNELS and voiced_ms <= 450 and energy < 0.55:
        return Decision("backchannel", 0.9, [f"ack={text}", f"voiced={voiced_ms}ms"])
    if words and all(w in BACKCHANNELS for w in words) and voiced_ms <= 1000:
        return Decision("backchannel", 0.85, ["repeated_ack_only"])
    if voiced_ms >= 280 and (len(words) >= 2 or energy >= 0.55):
        return Decision("barge_in", 0.9, [f"voiced={voiced_ms}ms", f"words={len(words)}"])
    if voiced_ms < 180:  # cough / click / echo blip: ignore, keep listening
        return Decision("continue", 0.5, ["too_short_to_interrupt"])
    return Decision("continue", 0.5, ["ambiguous_overlap_wait_more_frames"])

# ---------- Response shaping: compact UI-tree, image only on demand ----------
def shape_response(tree: dict, image_ref: str | None, user_asked_visual: bool) -> dict:
    """Default payload is the compact UI tree (roles+labels+actions), which the
    phone can render/speak without pixels. An image reference is attached ONLY
    when the user asked to see something — never by default, never base64 here."""
    out = {"kind": "ui_tree", "tree": tree}
    if user_asked_visual and image_ref:
        out["image_ref"] = image_ref
    return out

def timed(fn, *a, **kw):
    t0 = time.perf_counter(); r = fn(*a, **kw)
    return r, (time.perf_counter() - t0) * 1000.0
