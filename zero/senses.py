"""Original six-sense frame for Zero, wired to Blood routing and harness.

Senses are small specialist inputs; skills are methods; agents wrap one
sense each; Blood routes execute/escalate/silence/confirm; Rust guards
scope and verification. No nose. This is a measured contract slice, not
an installed ASR, OCR, TTS, or device-control engine.
"""
from dataclasses import dataclass, field

SENSES = ("ear", "eye", "tongue", "touch", "context", "memory")
PRIVACY = ("public", "personal", "secret")


@dataclass
class Observation:
    sense: str
    kind: str
    text: str = ""
    confidence: float = 0.0
    source: str = "local"
    privacy: str = "personal"
    element_id: str | None = None
    bbox: tuple | None = None
    dialect: str | None = None
    directed_at_mute: bool | None = None
    timestamp_ms: int = 0

    def __post_init__(self):
        if self.sense not in SENSES:
            raise ValueError("unknown sense")
        if self.privacy not in PRIVACY:
            raise ValueError("unknown privacy class")
        if not 0.0 <= self.confidence <= 1.0:
            raise ValueError("confidence out of range")
        if self.bbox is not None and len(self.bbox) != 4:
            raise ValueError("bbox needs x,y,w,h")


@dataclass
class SenseFrame:
    observations: list = field(default_factory=list)
    budget_chars: int = 4000

    def add(self, observation):
        self.observations.append(observation)
        return observation

    def by_sense(self, sense):
        return [o for o in self.observations if o.sense == sense]

    def pack(self):
        """Smallest sufficient context; secrets never enter the pack."""
        lines = []
        dropped = []
        used = 0
        ranked = sorted(
            self.observations,
            key=lambda o: (-o.confidence, o.timestamp_ms),
        )
        for obs in ranked:
            if obs.privacy == "secret":
                dropped.append((obs.sense, "secret"))
                continue
            if obs.confidence < 0.35:
                dropped.append((obs.sense, "low-confidence"))
                continue
            line = "[%s/%s %.2f %s] %s" % (
                obs.sense, obs.kind, obs.confidence, obs.source,
                obs.text.strip(),
            )
            if used + len(line) > self.budget_chars:
                dropped.append((obs.sense, "budget"))
                continue
            lines.append(line)
            used += len(line)
        return {"context": "\n".join(lines), "chars": used,
                "dropped": dropped}

    def decide(self):
        """Blood decision: execute, escalate, silence, or confirm."""
        if not self.observations:
            return {"decision": "silence", "reason": "no-observation"}
        ear = self.by_sense("ear")
        if ear and all(o.directed_at_mute is False for o in ear):
            return {"decision": "silence", "reason": "talking-to-people"}
        touch = self.by_sense("touch")
        if touch and any(not o.element_id for o in touch):
            return {"decision": "confirm", "reason": "touch-needs-element-id"}
        strong = [o for o in self.observations if o.confidence >= 0.65]
        if not strong:
            return {"decision": "escalate", "reason": "weak-senses"}
        senses = sorted({o.sense for o in strong})
        return {"decision": "execute", "reason": "strong-senses",
                "senses": senses,
                "agents": ["%s-agent" % sense for sense in senses]}


def eye_layers(accessibility, diff, ocr, detector, vision):
    """Eye escalation order; stop at the first confident local layer."""
    for name, obs in (
        ("accessibility", accessibility),
        ("screen-diff", diff),
        ("local-ocr", ocr),
        ("element-detector", detector),
        ("vision-escalation", vision),
    ):
        if obs is not None and obs.confidence >= 0.65:
            return {"layer": name, "observation": obs,
                    "escalated": name == "vision-escalation"}
    return {"layer": "escalate", "observation": None, "escalated": True}


def ear_gate(wake_on, directed, confidence):
    if not wake_on:
        return {"decision": "silence", "mic": "off", "reason": "wake-off"}
    if directed is False:
        return {"decision": "silence", "mic": "vad-only",
                "reason": "talking-to-people"}
    if confidence < 0.5:
        return {"decision": "escalate", "mic": "on",
                "reason": "weak-speech"}
    return {"decision": "execute", "mic": "on", "reason": "directed"}


def tongue_plan(text, language, interruptible=True):
    first = text.strip().split(".")[0].strip()
    return {"first_sentence": first, "language": language,
            "interruptible": interruptible,
            "stream": True, "voice": "human-multilingual"}


def touch_plan(element_id, action, verified_diff):
    if not element_id:
        return {"decision": "confirm", "reason": "no-element-id"}
    if action not in ("tap", "type", "scroll", "send"):
        return {"decision": "reject", "reason": "unknown-action"}
    return {"decision": "execute" if verified_diff else "verify",
            "element_id": element_id, "action": action,
            "stop": "owner-takeover-always"}
