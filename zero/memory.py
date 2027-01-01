"""Original Zero memory slice: graph facts with two times and safe branches.

Ideas only, rebuilt originally: spreading activation, bitemporal facts
(valid time + recorded time), and an isolated branch that can never lock
or mutate main. Sharing and training are off by default. No external code.
"""
from dataclasses import dataclass, field

PRIVACY = ("public", "personal", "secret")


@dataclass
class Fact:
    fid: str
    subject: str
    predicate: str
    obj: str
    source: str
    confidence: float
    privacy: str = "personal"
    valid_from: int = 0
    valid_to: int | None = None
    recorded_at: int = 0
    invalidated_at: int | None = None
    share: bool = False
    train: bool = False

    def visible(self, as_of_valid=None, as_of_recorded=None):
        if self.invalidated_at is not None and (
            as_of_recorded is None or self.invalidated_at <= as_of_recorded
        ):
            return False
        if as_of_valid is not None:
            if self.valid_from > as_of_valid:
                return False
            if self.valid_to is not None and as_of_valid >= self.valid_to:
                return False
        if as_of_recorded is not None and self.recorded_at > as_of_recorded:
            return False
        return True


class Memory:
    def __init__(self):
        self.facts = {}
        self.branches = {}

    def add(self, fact, branch=None):
        if fact.privacy not in PRIVACY:
            raise ValueError("unknown privacy class")
        if not fact.source:
            raise ValueError("fact needs a source")
        if not 0.0 <= fact.confidence <= 1.0:
            raise ValueError("confidence out of range")
        if fact.privacy == "secret" and (fact.share or fact.train):
            raise ValueError("secret facts never share or train")
        store = self.facts if branch is None else self.branches.setdefault(branch, {})
        store[fact.fid] = fact
        return fact.fid

    def fork(self, name):
        if name in self.branches:
            raise ValueError("branch exists")
        self.branches[name] = {}
        return name

    def discard(self, name):
        self.branches.pop(name, None)

    def merge_preview(self, name):
        """Branch facts that would enter main. Preview only; never locks main."""
        return sorted(self.branches.get(name, {}).keys())

    def apply_merge(self, name, approved_by_owner):
        if not approved_by_owner:
            raise PermissionError("merge needs owner approval (Rust guard)")
        moved = []
        for fid, fact in list(self.branches.get(name, {}).items()):
            if fid not in self.facts:  # branch can never overwrite main
                self.facts[fid] = fact
                moved.append(fid)
        self.discard(name)
        return sorted(moved)

    def forget(self, topic):
        """Real forget: delete matching facts from main and every branch."""
        removed = 0
        for store in [self.facts, *self.branches.values()]:
            for fid in [k for k, f in store.items()
                        if topic in (f.subject, f.obj, f.predicate)]:
                del store[fid]
                removed += 1
        return removed

    def search(self, terms, as_of_valid=None, as_of_recorded=None, top=5):
        """Root-ish term match plus one spreading-activation hop over links."""
        terms = [t for t in terms if t]
        if not terms:
            return []
        visible = [f for f in self.facts.values()
                   if f.visible(as_of_valid, as_of_recorded)]
        score = {}
        for f in visible:
            hits = sum(1 for t in terms
                       if t in f.subject or t in f.obj or t in f.predicate)
            if hits:
                score[f.fid] = hits * f.confidence
        # Spreading activation: neighbours of a hit gain a smaller score,
        # so a two-document bridge can surface in the same top list.
        by_node = {}
        for f in visible:
            by_node.setdefault(f.subject, []).append(f)
            by_node.setdefault(f.obj, []).append(f)
        for fid, base in list(score.items()):
            f = self.facts[fid]
            for node in (f.subject, f.obj):
                for nb in by_node.get(node, []):
                    if nb.fid != fid:
                        score[nb.fid] = max(score.get(nb.fid, 0.0), base * 0.5)
        ranked = sorted(score.items(), key=lambda kv: -kv[1])
        return [self.facts[fid] for fid, _ in ranked[:top]]
