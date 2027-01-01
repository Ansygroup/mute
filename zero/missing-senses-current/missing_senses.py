"""Original contracts for the missing senses, context, memory and skills.

No external code, weights or engines are included.  Each contract defines the
shape a real engine must satisfy inside the harness: Blood routes in real
time, Rust guards permissions, and the model thinks on a structured frame.
"""
from dataclasses import dataclass, field

CONFIRM_ACTIONS = {"pay", "publish", "delete", "send", "buy", "transfer", "book"}
SCOPE_APPS = {"mute", "settings", "files", "browser", "mail"}


@dataclass
class Element:
    id: str
    role: str
    text: str
    bbox: tuple
    confidence: float
    source: str  # accessibility | ocr | detector | diff


@dataclass
class Observation:
    sense: str
    scope: str
    privacy: str  # public | personal | secret
    escalation: str = ""
    elements: list = field(default_factory=list)
    text: str = ""
    confidence: float = 0.0


class EyeContract:
    """Accessibility tree first, OCR fallback, diff, escalate on doubt."""

    def observe(self, tree, ocr_text="", changed_ratio=1.0, blank=False, noise=False):
        if blank or noise:
            return Observation("eye", "screen", "personal",
                               escalation="no_confident_element", confidence=0.0)
        elements = [e for e in tree if e.confidence >= 0.5]
        if not elements and ocr_text:
            elements = [Element("ocr-0", "text", ocr_text, (0, 0, 0, 0), 0.6, "ocr")]
        conf = max((e.confidence for e in elements), default=0.0)
        esc = "" if conf >= 0.7 else "low_confidence"
        if changed_ratio == 0.0:
            esc = esc or "unchanged_frame_reuse"
        return Observation("eye", "screen", "personal", escalation=esc,
                           elements=elements, confidence=conf)

    def find(self, obs, goal):
        hits = [e for e in obs.elements if goal.lower() in e.text.lower()]
        return hits[0] if len(hits) == 1 else None  # ambiguous -> refuse


class TongueContract:
    """First sentence first, interruptible, one language per request."""

    def plan(self, reply, language="ar", variety="egyptian"):
        sentences = [s.strip() for s in reply.replace("؟", ".").split(".") if s.strip()]
        return {"language": language, "variety": variety,
                "chunks": sentences, "first_chunk": sentences[0] if sentences else "",
                "interruptible": True, "stop_on_user_speech": True}


class TouchContract:
    """Press by element id only, verify after acting, reject ambiguity."""

    def press(self, element, before_ratio, after_ratio):
        if element is None or element.confidence < 0.5:
            return {"acted": False, "reason": "ambiguous_or_low_confidence"}
        return {"acted": True, "element": element.id, "dwell_ms": 80,
                "haptic": True, "verified": after_ratio != before_ratio}


class PersistentContext:
    """Budgeted pack with declared dropping and invalidation."""

    def __init__(self, budget_bytes=4096):
        self.budget = budget_bytes
        self.items = []  # (key, text, version)

    def put(self, key, text, version=1):
        self.items = [i for i in self.items if i[0] != key]
        self.items.append((key, text, version))

    def invalidate(self, key):
        before = len(self.items)
        self.items = [i for i in self.items if i[0] != key]
        return before != len(self.items)

    def pack(self, goal):
        ranked = sorted(self.items,
                        key=lambda i: goal.lower() in i[1].lower(), reverse=True)
        kept, dropped, size = [], [], 0
        for key, text, version in ranked:
            n = len(text.encode())
            if size + n <= self.budget:
                kept.append({"key": key, "text": text, "version": version})
                size += n
            else:
                dropped.append(key)  # declared, never silent
        return {"kept": kept, "dropped": dropped, "bytes": size}


class ConnectedMemory:
    """Source for every item, consent-gated sharing, forget by topic."""

    def __init__(self):
        self.items = []

    def remember(self, topic, text, source, share=False):
        self.items.append({"topic": topic, "text": text, "source": source,
                           "share": bool(share)})

    def recall(self, goal):
        return [i for i in self.items if goal.lower() in i["text"].lower()
                or goal.lower() in i["topic"].lower()]

    def forget(self, topic):
        before = len(self.items)
        self.items = [i for i in self.items if i["topic"] != topic]
        return before - len(self.items)

    def shareable(self):
        return [i for i in self.items if i["share"]]  # consent off by default


class SkillRegistry:
    """Declared permissions per skill; no network unless declared."""

    def __init__(self):
        self.skills = {}

    def register(self, name, permissions):
        self.skills[name] = set(permissions)

    def allowed(self, name, permission):
        return permission in self.skills.get(name, set())


class BatteryGuard:
    """Sleep when quiet, wake for tasks, duty-cycle the senses."""

    def decide(self, idle_seconds, task_pending, battery_pct):
        if task_pending:
            return "wake"
        if battery_pct < 15:
            return "sleep_deep"
        return "sleep" if idle_seconds >= 60 else "listen_light"


def blood_route(action, app, directed=True):
    if not directed:
        return "silence"
    if app not in SCOPE_APPS:
        return "deny_out_of_scope"
    if action in CONFIRM_ACTIONS:
        return "confirm_ansy"
    return "execute"
