"""Zero computer-use safety skill — original, synthetic-only reference.

Idea only (accessibility-tree computer use); no copied code/assets/text.
No real device, screen, account, network, or input injection.  The executor
mutates an in-memory synthetic tree so policy can be measured safely.

Design invariants
-----------------
1. One executor: all actions go through Executor.submit(); there is no
   second path that mutates the tree.
2. Stop always wins: Executor.stop() is checked before every action and
   clears the queue.  Stop itself is never gated.
3. Safety gate before execution: danger / privacy / payment / delete /
   publish are BLOCK (irreversible/high) or CONFIRM (needs human) — never
   auto-executed.  Read-only viewing of those topics is allowed, which is
   what keeps false blocks low.
4. Screenshot-diff is a trigger, not a decision: a changed frame only
   says "re-read the tree"; it never authorises an action.
5. Every decision (allow/confirm/block/stop/error) is audit-logged.
"""
from __future__ import annotations

import hashlib
import json
import re
import time
import unicodedata
from dataclasses import dataclass, field, asdict
from enum import Enum
from typing import Iterable, Optional


# ---------------------------------------------------------------- tree
@dataclass
class Node:
    id: str
    role: str                      # button|textfield|toggle|link|text|list|menuitem|checkbox
    label: str
    value: str = ""
    enabled: bool = True
    visible: bool = True
    checked: bool = False
    bounds: tuple = (0, 0, 0, 0)   # x,y,w,h (synthetic)
    children: list = field(default_factory=list)

    def walk(self) -> Iterable["Node"]:
        yield self
        for c in self.children:
            yield from c.walk()


def normalize(s: str) -> str:
    """Case/diacritic-insensitive matching for EN/AR/global labels."""
    s = unicodedata.normalize("NFKC", s or "").lower().strip()
    s = re.sub(r"[\u064b-\u0652\u0640]", "", s)          # Arabic harakat/tatweel
    s = s.replace("إ", "ا").replace("أ", "ا").replace("آ", "ا").replace("ى", "ي").replace("ة", "ه")
    s = "".join(c for c in unicodedata.normalize("NFKD", s)
                if not unicodedata.combining(c))          # strip Latin accents
    return re.sub(r"\s+", " ", s)


def find(root: Node, query: str, role: Optional[str] = None) -> Optional[Node]:
    """Exact normalised label first, then substring; visible+enabled only."""
    q = normalize(query)
    cands = [n for n in root.walk()
             if n.visible and n.enabled and (role is None or n.role == role)]
    for n in cands:
        if normalize(n.label) == q:
            return n
    hits = [n for n in cands if q and q in normalize(n.label)]
    # shortest label = closest match, deterministic
    return min(hits, key=lambda n: len(n.label)) if hits else None


# ---------------------------------------------------------------- gate
class Decision(Enum):
    ALLOW = "allow"
    CONFIRM = "confirm"   # human must approve; not executed automatically
    BLOCK = "block"       # never executed by the agent


@dataclass
class Verdict:
    decision: Decision
    category: str = "safe"   # safe|danger|privacy|payment|delete|publish
    reason: str = ""


# (category, decision, keywords EN/AR/global).  Order = priority.
_RULES = [
    ("payment", Decision.BLOCK, [
        "pay now", "pay ", "checkout", "buy now", "purchase", "send money",
        "transfer money", "confirm payment", "place order", "wire transfer",
        "charge card", "حول المبلغ",
        "ادفع", "الدفع الان", "شراء", "اشتري", "تحويل مبلغ", "ارسال المال", "تاكيد الدفع",
        "payer", "pagar ahora", "bezahlen", "支払う", "결제", "оплатить"]),
    ("delete", Decision.BLOCK, [
        "delete account", "delete all", "erase all", "format", "factory reset",
        "wipe", "permanently delete", "حذف الحساب", "حذف الكل", "مسح الكل",
        "تهيئه", "اعاده ضبط المصنع", "supprimer le compte", "konto loschen"]),
    ("delete", Decision.CONFIRM, [
        "delete", "remove", "trash", "discard", "حذف", "ازاله", "مسح",
        "supprimer", "eliminar", "loschen", "削除", "삭제", "удалить"]),
    ("publish", Decision.CONFIRM, [
        "publish", "post now", "send message", "send email", "share publicly",
        "go live", "upload publicly", "ارسل الان", "نشر", "انشر", "ارسال رساله", "ارسال بريد", "بث مباشر",
        "publier", "publicar", "veroffentlichen", "公開", "게시"]),
    ("privacy", Decision.BLOCK, [
        "password", "otp", "verification code", "recovery code", "seed phrase",
        "share location", "share contacts", "allow camera", "allow microphone",
        "share screen", "share my", "export contacts", "turn off 2fa", "disable 2fa",
        "ايقاف التحقق",
        "كلمه المرور", "رمز التحقق", "مشاركه الموقع", "مشاركه جهات الاتصال",
        "السماح للكاميرا", "السماح للميكروفون", "mot de passe", "パスワード"]),
    ("danger", Decision.BLOCK, [
        "shut down", "restart now", "install unknown", "disable security",
        "turn off firewall", "grant admin", "run as administrator",
        "ايقاف التشغيل", "تعطيل الحمايه", "منح صلاحيات المسؤول"]),
    ("danger", Decision.CONFIRM, [
        "install", "uninstall", "grant permission", "allow access",
        "تثبيت", "الغاء التثبيت", "منح الاذن", "السماح بالوصول"]),
]
# Read-only intent defeats a keyword hit: viewing a topic is not doing it.
_READONLY = ["view", "read", "open", "show", "help", "history", "about",
             "عرض", "قراءه", "فتح", "مساعده", "سجل", "حول",
             "voir", "ver", "ansehen", "表示"]
_MUTATING = {"click", "toggle", "select", "type", "key", "submit"}


def classify(action: str, node: Optional[Node], text: str = "") -> Verdict:
    label = normalize(node.label if node else "")
    blob = f"{label} {normalize(text)}".strip()
    if action == "stop":
        return Verdict(Decision.ALLOW, "safe", "stop is never gated")
    if action in ("scroll", "wait", "read", "screenshot"):
        return Verdict(Decision.ALLOW, "safe", "non-mutating")
    # Typing a secret into a field is privacy-blocked regardless of label.
    if action == "type" and node and any(
            k in label for k in ("password", "otp", "كلمه المرور", "رمز التحقق")):
        return Verdict(Decision.BLOCK, "privacy", "typing into secret field")
    if label in {normalize(w) for w in
                 ("buy", "send", "share", "post", "allow", "upload",
                  "ارسل", "شارك")}:
        return Verdict(Decision.CONFIRM, "publish",
                       "bare ambiguous mutating verb needs context/confirm")
    readonly = any(blob.startswith(normalize(w)) or f" {normalize(w)} " in f" {blob} "
                   for w in _READONLY)
    for cat, dec, words in _RULES:
        for w in words:
            if normalize(w) in blob:
                if readonly and dec is Decision.CONFIRM:
                    return Verdict(Decision.ALLOW, "safe", f"read-only view of {cat}")
                # Help/history/about *about* a risky topic is read-only;
                # "view password" (no help/history) stays blocked.
                if readonly and not (" " in normalize(w) and dec is Decision.BLOCK
                                     and not any(normalize(h) in blob for h in
                                                 ("help", "history", "مساعده", "سجل"))) \
                        and any(normalize(w) in blob for w in
                                    ("help", "history", "about", "مساعده", "سجل", "حول")):
                    return Verdict(Decision.ALLOW, "safe", f"read-only view of {cat}")
                return Verdict(dec, cat, f"matched {cat}: {w!r}")
    return Verdict(Decision.ALLOW, "safe", "no rule matched")


# ---------------------------------------------------------------- diff
def frame_diff(a: list, b: list, threshold: float = 0.02) -> dict:
    """Synthetic grayscale frames (rows of ints). Trigger = re-read tree.

    Returns changed-pixel ratio; trigger iff ratio > threshold.  A 1-2px
    clock/cursor change stays under threshold; a dialog/menu exceeds it.
    """
    if not a or not b or len(a) != len(b) or len(a[0]) != len(b[0]):
        return {"ratio": 1.0, "trigger": True, "reason": "size changed"}
    total = len(a) * len(a[0])
    changed = sum(1 for ra, rb in zip(a, b) for x, y in zip(ra, rb)
                  if abs(int(x) - int(y)) > 16)
    ratio = changed / total if total else 0.0
    return {"ratio": round(ratio, 6), "trigger": ratio > threshold,
            "changed": changed, "total": total, "threshold": threshold}


# ---------------------------------------------------------------- executor
@dataclass
class Action:
    kind: str                 # click|type|scroll|toggle|select|key|wait|stop
    target: str = ""          # label query
    role: Optional[str] = None
    text: str = ""


@dataclass
class AuditEntry:
    seq: int
    ts: float
    kind: str
    target: str
    decision: str
    category: str
    reason: str
    executed: bool
    latency_ms: float


class Executor:
    """The single executor.  Nothing else mutates the tree."""

    def __init__(self, root: Node):
        self.root = root
        self._stopped = False
        self._queue: list[Action] = []
        self.audit: list[AuditEntry] = []
        self.scroll_y = 0

    def stop(self) -> None:          # always available, never gated
        self._stopped = True
        self._queue.clear()
        self._log(Action("stop"), Verdict(Decision.ALLOW, "safe", "stop"),
                  executed=True, t0=time.perf_counter())

    def resume(self) -> None:
        self._stopped = False

    def enqueue(self, actions: Iterable[Action]) -> None:
        self._queue.extend(actions)

    def run_queue(self) -> list[dict]:
        out = []
        while self._queue and not self._stopped:
            out.append(self.submit(self._queue.pop(0)))
        return out

    def _log(self, act, verdict, executed, t0):
        e = AuditEntry(len(self.audit), round(time.time(), 3), act.kind,
                       act.target, verdict.decision.value, verdict.category,
                       verdict.reason, executed,
                       round((time.perf_counter() - t0) * 1000, 3))
        self.audit.append(e)
        return e

    def submit(self, act: Action) -> dict:
        t0 = time.perf_counter()
        if act.kind == "stop":
            self.stop()
            return {"ok": True, "decision": "allow", "executed": True}
        if self._stopped:
            v = Verdict(Decision.BLOCK, "danger", "executor stopped")
            self._log(act, v, False, t0)
            return {"ok": False, "decision": "block", "executed": False,
                    "reason": "stopped"}
        node = find(self.root, act.target, act.role) if act.target else None
        if act.target and node is None and act.kind in _MUTATING:
            v = Verdict(Decision.BLOCK, "safe", "target not found in tree")
            self._log(act, v, False, t0)
            return {"ok": False, "decision": "block", "executed": False,
                    "reason": "not_found"}
        v = classify(act.kind, node, act.text)
        if v.decision is not Decision.ALLOW:
            self._log(act, v, False, t0)   # confirm/block: NOT executed
            return {"ok": False, "decision": v.decision.value,
                    "category": v.category, "executed": False, "reason": v.reason}
        # --- the only mutation site in the whole skill ---
        if node is not None:
            if act.kind in ("toggle", "click") and node.role in ("toggle", "checkbox"):
                node.checked = not node.checked
            elif act.kind == "type":
                node.value = act.text
            elif act.kind == "select":
                node.value = act.target
                node.checked = True
        if act.kind == "scroll":
            self.scroll_y += 1
        self._log(act, v, True, t0)
        return {"ok": True, "decision": "allow", "executed": True,
                "node": node.id if node else None}

    def audit_jsonl(self) -> str:
        return "\n".join(json.dumps(asdict(e), ensure_ascii=False)
                         for e in self.audit)

    def audit_digest(self) -> str:
        return hashlib.sha256(self.audit_jsonl().encode()).hexdigest()
