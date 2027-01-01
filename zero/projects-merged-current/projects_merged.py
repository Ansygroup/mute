"""Original integration of six project ideas into Zero's senses harness.

Ideas only, no code copied or installed from any of them:
- TinyASR idea: cheap VAD gate, streaming partial words, accurate second
  pass, one language pack at a time, licence pinned before any engine use.
- EYRA idea: accessibility tree first with numbered refs, screen diff,
  OCR only as fallback, read-only by default, secrets masked.
- Pokka idea: optional multilingual tongue pack, one language/variety per
  request, first sentence first, instant interrupt.
- bctx idea: context slices under a strict budget, impact radius,
  incremental index with explicit invalidation.
- BloodDB idea: branched memory with snapshots, guarded merge, rollback.
- Cortex idea: local readable memory, source/confidence/expiry per item,
  forget by topic, sharing off by default.

Blood routes (execute/confirm/deny/silence); the Rust guard owns scope
and confirmation. No external engine is named Zero; engines plug in
behind these contracts only after licence pinning and device measurement.
"""
from dataclasses import dataclass, field

DANGER = ("pay", "publish", "delete", "send", "book", "transfer")


@dataclass
class Observation:
    sense: str
    text: str
    confidence: float
    source: str
    scope: str = "task"
    privacy: str = "local"
    escalation: str = ""


class Ear:
    """TinyASR idea: VAD gate -> partials -> second pass, one pack."""

    def __init__(self, pack="ar"):
        self.pack = pack
        self.partials = []

    def feed(self, chunk, speech=True):
        if not speech:
            return None  # VAD gate: ASR never runs on silence
        self.partials.append(chunk)
        return Observation("ear", " ".join(self.partials), 0.6, "partial")

    def finish(self, directed=True):
        text = " ".join(self.partials)
        self.partials = []
        if not directed:
            return Observation("ear", text, 0.9, "second-pass",
                               escalation="undirected-speech")
        return Observation("ear", text, 0.95, "second-pass")


class Eye:
    """EYRA idea: tree first, numbered refs, diff, OCR fallback, masking."""

    def __init__(self):
        self.prev = {}

    def see(self, tree, ocr_text=""):
        refs, masked = {}, 0
        for i, el in enumerate(tree):
            label = el["label"]
            if el.get("secret"):
                label, masked = "***", masked + 1
            refs[f"e{i}"] = {**el, "label": label}
        changed = [r for r, el in refs.items()
                   if self.prev.get(r, {}).get("label") != el["label"]]
        self.prev = refs
        if not refs and ocr_text:
            return Observation("eye", ocr_text, 0.5, "ocr-fallback",
                               escalation="no-tree")
        if not refs:
            return Observation("eye", "", 0.0, "tree",
                               escalation="blank-or-noise")
        return Observation("eye", f"{len(refs)} refs, {len(changed)} changed,"
                           f" {masked} masked", 0.95, "tree")


class Tongue:
    """Pokka idea: optional pack, one variety per request, interruptible."""

    def __init__(self, installed=False):
        self.installed = installed
        self.speaking = False

    def say(self, sentences, lang="ar-EG"):
        if not self.installed:
            return Observation("tongue", "", 0.0, "pack-absent",
                               escalation="optional-pack-not-installed")
        self.speaking = True
        return Observation("tongue", sentences[0], 0.9, f"pack:{lang}")

    def interrupt(self):
        was, self.speaking = self.speaking, False
        return was


class Context:
    """bctx idea: budgeted slices, impact radius, explicit invalidation."""

    def __init__(self, budget=2000):
        self.budget, self.index, self.dropped = budget, {}, []

    def add(self, name, text, deps=()):
        self.index[name] = (text, tuple(deps))

    def invalidate(self, name):
        hit = [n for n, (_, d) in self.index.items() if name in d]
        for n in [name, *hit]:
            self.index.pop(n, None)
        return sorted(hit)

    def pack(self, names):
        out, used = [], 0
        for n in names:
            text = self.index.get(n, ("", ()))[0]
            if used + len(text) > self.budget:
                self.dropped.append(n)  # declared, never silent
                continue
            out.append(text)
            used += len(text)
        return "\n".join(out)


@dataclass
class Memory:
    """BloodDB branches + Cortex readable items, guarded merge."""

    items: dict = field(default_factory=dict)
    branches: dict = field(default_factory=dict)
    sharing: bool = False

    def put(self, topic, text, source, confidence=0.9, branch="main"):
        store = self.items if branch == "main" else \
            self.branches.setdefault(branch, {})
        store[topic] = {"text": text, "source": source,
                        "confidence": confidence, "privacy": "local"}

    def merge_branch(self, branch, confirmed=False):
        if not confirmed:
            return "confirm"  # guarded merge, never silent
        self.items.update(self.branches.pop(branch, {}))
        return "merged"

    def rollback(self, branch):
        self.branches.pop(branch, None)
        return "rolled-back"

    def forget(self, topic):
        return self.items.pop(topic, None) is not None


def blood_route(obs, action="open", in_scope=True):
    if not in_scope:
        return "deny"
    if obs.escalation == "undirected-speech":
        return "silence"
    if any(d in action for d in DANGER):
        return "confirm"
    if obs.confidence < 0.45:
        return "escalate"
    return "execute"
