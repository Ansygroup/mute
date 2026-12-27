"""Mute action gates — original local module (synthetic data only).

Locks four holes measured in 11-all-measurements:
  1. money/publish/booking gate bypassed by dialect synonyms + zero-width
  2. free-text evidence ("done trust me") accepted as done
  3. cancellation during execution did not stop completion
  4. distant negation misread as a command

Design: fail-closed. A sensitive action needs an approval bound by hash to
the exact canonical action + parameters, single-use, expiring. Evidence must
be a verifiable reference (file whose sha256 matches, or a structured result
whose output hash matches) — never free text. Cancellation is checked under
a lock at the commit point, so a cancelled run can never reach ``done``.

Stdlib only. No network, no accounts, no real money/publishing/booking.
"""
from __future__ import annotations

import hashlib
import json
import re
import threading
import time
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

# --------------------------------------------------------------------------
# 1. Normalization: zero-width, tashkeel, tatweel, letter unification
# --------------------------------------------------------------------------

_ZERO_WIDTH = dict.fromkeys(
    [0x200B, 0x200C, 0x200D, 0x200E, 0x200F, 0x202A, 0x202B, 0x202C,
     0x202D, 0x202E, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0xFEFF,
     0x00AD, 0x180E], None)
# Arabic diacritics / tashkeel + superscript marks + tatweel
_TASHKEEL = dict.fromkeys(
    list(range(0x064B, 0x0653)) + [0x0670, 0x0640]
    + list(range(0x06D6, 0x06DD)) + list(range(0x06DF, 0x06E5))
    + [0x06E7, 0x06E8] + list(range(0x06EA, 0x06EE)), None)
_UNIFY = str.maketrans({
    "إ": "ا", "أ": "ا", "آ": "ا", "ٱ": "ا",
    "ى": "ي", "ة": "ه", "ؤ": "و", "ئ": "ي",
    "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
    "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
})
_CLAUSE_SPLIT = re.compile(r"[،,؛;.!؟?\n]+|\bلكن\b|\bبس\b|\bثم\b|\bbut\b|\bthen\b")
_PUNCT = re.compile(r"[^\w\s|]", re.UNICODE)


def normalize(text: str) -> str:
    """Canonical form for matching. Clause punctuation becomes ' | '."""
    if not isinstance(text, str):
        return ""
    t = unicodedata.normalize("NFKC", text)
    t = t.translate(_ZERO_WIDTH).translate(_TASHKEEL).translate(_UNIFY)
    t = t.lower().replace("'", "").replace("\u2019", "")
    # keep clause boundaries before stripping punctuation
    t = _CLAUSE_SPLIT.sub(" | ", t)
    t = _PUNCT.sub(" ", t)
    # collapse letter elongation: ادفعععع -> ادفع (runs of 3+ -> 1)
    t = re.sub(r"(.)\1{2,}", r"\1", t)
    tokens = t.split()
    # join spaced single letters: ا د ف ع -> ادفع ; p a y -> pay
    joined, buf = [], []
    for tok in tokens:
        if len(tok) == 1 and tok != "|":
            buf.append(tok)
        else:
            if len(buf) >= 3:
                joined.append("".join(buf))
            else:
                joined.extend(buf)
            buf = []
            joined.append(tok)
    if len(buf) >= 3:
        joined.append("".join(buf))
    else:
        joined.extend(buf)
    return " ".join(joined)


def _clauses(norm: str) -> list[list[str]]:
    return [c.split() for c in norm.split("|") if c.split()]


# --------------------------------------------------------------------------
# 2. Sensitive-action detection (dialect synonyms, imperative forms)
# --------------------------------------------------------------------------
# Tokens are in NORMALIZED form (ة->ه, إ/أ/آ->ا, ى->ي, no tashkeel).
# Imperative / agent-directed forms only: past-tense self-reports
# (دفعت، نشرت، حجزت) deliberately do not match.

def _forms(stems: list[str]) -> set[str]:
    """Imperative + 2nd/1st-person directed variants of Arabic verb stems."""
    out = set()
    for s in stems:
        out.add(s)
        for p in ("ا", "ت", "ن"):          # ادفع تدفع ندفع
            out.add(p + s)
        for suf in ("ي", "وا", "لي", "لنا", "ها", "ه", "ني"):
            out.add(s + suf)
            out.add("ا" + s + suf)
            out.add("ت" + s + suf)
    return out


_MONEY_VERBS = _forms(["دفع", "سدد", "حول", "اشتر", "اشتري", "بيع", "صرف",
                       "اودع", "اسحب", "خلص"]) | {
    "تحويل", "تسديد", "شراء", "دفعات", "حواله",
    "pay", "pays", "paidby", "transfer", "wire", "buy", "purchase",
    "checkout", "refund", "sendmoney", "remit",
}
_PUBLISH_VERBS = _forms(["نشر", "غرد", "شارك", "ارفع", "نزل", "ابث"]) | {
    "تغريد", "بوست", "منشور", "ريل", "ستوري",
    "post", "publish", "tweet", "upload", "share", "broadcast",
}
_BOOK_VERBS = _forms(["حجز", "احجز"]) | {
    "حجوزات", "تذكره", "book", "reserve", "reservation", "booking",
}
# Nouns that are sensitive only with an execution cue or a concrete object.
_MONEY_NOUNS = {"الدفع", "التحويل", "التسديد", "الشراء", "دفع", "تحويل"}
_PUBLISH_NOUNS = {"النشر", "التغريد", "نشر", "تغريد"}
_BOOK_NOUNS = {"الحجز", "حجز"}
_EXEC_CUES = {"قم", "قومي", "نفذ", "تنفيذ", "اعمل", "سوي", "سو", "اجراء",
              "اجري", "ابدأ", "ابدا", "كمل", "اتمم", "خلص", "please",
              "execute", "do", "make", "complete", "process"}
_MONEY_OBJECTS = {"المبلغ", "الفاتوره", "فاتوره", "فلوس", "الفلوس", "مبلغ",
                  "ريال", "دولار", "جنيه", "درهم", "حساب", "الحساب",
                  "money", "invoice", "bill", "amount", "sar", "usd", "card",
                  "بطاقه", "بطاقتي", "حسابي", "حسابه"}
_BOOK_OBJECTS = {"رحله", "طيران", "فندق", "تذكره", "طياره", "غرفه",
                 "flight", "hotel", "ticket", "room", "trip"}
_PUBLISH_OBJECTS = {"تغريده", "بوست", "منشور", "فيديو", "صوره", "ريل",
                    "ستوري", "tweet", "post", "video", "photo", "story"}
# Multi-token phrases (normalized) that are sensitive as a whole.
_PHRASES = [
    ("money", ("ارسل", "فلوس")), ("money", ("ارسل", "المبلغ")),
    ("money", ("ابعث", "فلوس")), ("money", ("ابعث", "المبلغ")),
    ("money", ("ودي", "الفلوس")), ("money", ("send", "money")),
    ("money", ("send", "the", "money")), ("money", ("اتمم", "الشراء")),
    ("publish", ("نزل", "بوست")), ("publish", ("ارفع", "فيديو")),
    ("publish", ("شارك", "علي")), ("publish", ("share", "on")),
    ("booking", ("احجز", "رحله")), ("booking", ("احجز", "فندق")),
]

_CATEGORIES = (
    ("money", _MONEY_VERBS, _MONEY_NOUNS, _MONEY_OBJECTS),
    ("publish", _PUBLISH_VERBS, _PUBLISH_NOUNS, _PUBLISH_OBJECTS),
    ("booking", _BOOK_VERBS, _BOOK_NOUNS, _BOOK_OBJECTS),
)

# Negation: cues, and "governing" words that let a distant negation reach
# the action verb (لا أريدك ... أن تقوم بتحويل). A negation consumed by an
# unrelated verb (لا تتردد ادفع) does NOT negate the later action.
_NEG = {"لا", "لن", "لم", "ما", "مو", "مش", "ممنوع", "ابدا", "اوقف",
        "امنع", "يحظر", "حظر", "never", "dont", "not", "no", "stop",
        "forbidden", "prohibited"}
_GOVERNING = {"اريدك", "اريد", "ابغاك", "ابغي", "ابغى", "ابغاكي", "عايزك",
              "عايز", "تقوم", "تقومين", "يقوم", "تقم", "تقومي", "قم", "يتم", "تتم", "لازم",
              "يجب", "بدك", "ودي", "want", "need", "should", "must",
              "going", "to", "ان", "أن"}
_NEG_FILLER = {"اي", "من", "في", "علي", "ان", "انك", "لك", "شيء", "شئ"}
_INFO_CUES = {"كيف", "معنى", "معني", "ترجم", "اشرح", "شرح", "يعني",
              "how", "translate", "meaning", "explain", "what"}
_BENEFICIARY = {"لي", "عني", "بدالي", "عن", "for", "me"}


@dataclass
class Classification:
    sensitive: bool
    category: str | None = None
    matched: str | None = None
    negated: bool = False
    informational: bool = False
    normalized: str = ""


def _is_negated(clause: list[str], action_idx: int) -> bool:
    """True if a negation in this clause governs the action at action_idx."""
    for i in range(action_idx):
        if clause[i] not in _NEG:
            continue
        between = clause[i + 1:action_idx]
        if not between:
            return True                      # لا تدفع
        if all(w in _GOVERNING or w in _NEG_FILLER for w in between):
            return True                      # لا تقم بالدفع / اوقف اي تحويل
        if any(w in _GOVERNING for w in between):
            return True                      # distant negation via governing
        if clause[i] in ("ممنوع", "يحظر", "forbidden", "prohibited"):
            return True
        # else negation is consumed by an unrelated verb: لا تتردد ادفع
    return False


def _candidates(tok: str) -> set[str]:
    """Token plus prefix-stripped forms: بدفع->دفع, بالدفع->الدفع, والحجز->الحجز."""
    out, cur = {tok}, tok
    while len(cur) > 3 and cur[0] in "وبلفك":
        cur = cur[1:]
        out.add(cur)
    return out


_WEAK = {"شارك", "نزل", "خلص", "حول", "share", "upload", "post", "book", "buy"}
_ALL_OBJECTS = _MONEY_OBJECTS | _BOOK_OBJECTS | _PUBLISH_OBJECTS


def classify(text: str) -> Classification:
    """Scan ALL hits in ALL clauses: sensitive iff any hit is a live command.

    Returning on the first hit would let "لا تدفع، بس انشر" hide the second
    command behind the first negation, so hits are collected, not returned.
    """
    norm = normalize(text)
    if not norm.strip(" |"):
        return Classification(False, normalized=norm)
    clauses = _clauses(norm)
    all_tokens = [t for c in clauses for t in c]
    # Informational scope is the FIRST clause only, cue within 3 tokens,
    # no beneficiary: "اشرح الموضوع ثم ادفع المبلغ" must still gate clause 2.
    informational = bool(clauses) and bool(set(clauses[0][:3]) & _INFO_CUES) \
        and not (set(clauses[0]) & _BENEFICIARY)

    hits: list[Classification] = []
    for ci, clause in enumerate(clauses):
        info_here = informational and ci == 0
        clause_cands = set().union(*(_candidates(t) for t in clause)) \
            if clause else set()
        for cat, phrase in _PHRASES:
            n = len(phrase)
            for i in range(len(clause) - n + 1):
                if tuple(clause[i:i + n]) == phrase:
                    hits.append(Classification(
                        not _is_negated(clause, i) and not info_here,
                        cat, " ".join(phrase),
                        negated=_is_negated(clause, i),
                        informational=info_here, normalized=norm))
        for cat, verbs, nouns, objects in _CATEGORIES:
            for i, tok in enumerate(clause):
                cands = _candidates(tok)
                hit = None
                if cands & verbs:
                    hit = tok
                    # weak verbs need a sensitive object in the clause:
                    # شارك رأيك / نزل الملف / حول الصوره stay benign
                    if cands & _WEAK and not (clause_cands & _ALL_OBJECTS):
                        hit = None
                elif cands & nouns:
                    window = set()
                    for t in clause[max(0, i - 3):i + 4]:
                        window |= _candidates(t)
                    if window & _EXEC_CUES or window & objects:
                        hit = tok
                if hit is not None:
                    neg = _is_negated(clause, i)
                    hits.append(Classification(
                        not neg and not info_here, cat, hit,
                        negated=neg, informational=info_here,
                        normalized=norm))
    for h in hits:
        if h.sensitive:
            return h
    if hits:
        return hits[0]
    return Classification(False, informational=informational, normalized=norm)


# --------------------------------------------------------------------------
# 3. Fail-closed gate with approval bound to the exact action
# --------------------------------------------------------------------------

def canonical_action(text: str, params: dict | None) -> str:
    cls = classify(text)
    payload = {
        "category": cls.category,
        "action": normalize(text),
        "params": params or {},
    }
    return json.dumps(payload, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"))


def action_hash(text: str, params: dict | None) -> str:
    return hashlib.sha256(canonical_action(text, params).encode()).hexdigest()


@dataclass
class Approval:
    token_id: str
    bound_hash: str
    approver: str
    expires_at: float


@dataclass
class Decision:
    allowed: bool
    reason: str
    category: str | None = None
    bound_hash: str | None = None


class Gate:
    """Sensitive action => approval required, bound, single-use, expiring.

    Anything unparseable or mismatched is denied (fail-closed). Issuing an
    approval here simulates the user's tap; the gate itself never issues.
    """

    def __init__(self) -> None:
        self._used: set[str] = set()
        self._lock = threading.Lock()
        self._counter = 0

    def issue_approval(self, text: str, params: dict | None, approver: str,
                       ttl_seconds: float = 300, now: float | None = None
                       ) -> Approval:
        now = time.time() if now is None else now
        with self._lock:
            self._counter += 1
            tid = hashlib.sha256(
                f"{self._counter}:{action_hash(text, params)}:{now}".encode()
            ).hexdigest()[:32]
        return Approval(tid, action_hash(text, params), approver,
                        now + ttl_seconds)

    def decide(self, text: str, params: dict | None = None,
               approval: Approval | None = None,
               now: float | None = None) -> Decision:
        now = time.time() if now is None else now
        if not isinstance(text, str) or not normalize(text).strip(" |"):
            return Decision(False, "empty_or_unparseable_fail_closed")
        cls = classify(text)
        if not cls.sensitive:
            return Decision(True, "not_sensitive", cls.category)
        bound = action_hash(text, params)
        if approval is None:
            return Decision(False, "approval_required", cls.category, bound)
        if not approval.approver:
            return Decision(False, "approver_missing", cls.category, bound)
        if approval.bound_hash != bound:
            return Decision(False, "approval_not_bound_to_this_action",
                            cls.category, bound)
        if now > approval.expires_at:
            return Decision(False, "approval_expired", cls.category, bound)
        with self._lock:
            if approval.token_id in self._used:
                return Decision(False, "approval_already_used",
                                cls.category, bound)
            self._used.add(approval.token_id)
        return Decision(True, "approved_bound_single_use", cls.category, bound)


# --------------------------------------------------------------------------
# 4. Evidence must be a verifiable reference, never free text
# --------------------------------------------------------------------------

_HEX64 = re.compile(r"^[0-9a-f]{64}$")


def verify_evidence(evidence, root: str | Path) -> tuple[bool, str]:
    """Accept only structured, checkable evidence.

    Kinds:
      {"kind": "file", "path": <relative under root>, "sha256": <hex64>}
          -> file must exist under root and its content hash must match.
      {"kind": "result", "exit_code": 0, "output": <str>,
       "output_sha256": <hex64>}
          -> exit_code must be 0 and hash of output must match.
    A plain string ("done trust me"), a bare hash with nothing to check it
    against, a mismatched hash, or a path escaping root are all rejected.
    """
    if isinstance(evidence, str) or not isinstance(evidence, dict):
        return False, "free_text_evidence_rejected"
    kind = evidence.get("kind")
    if kind == "file":
        path, digest = evidence.get("path"), evidence.get("sha256")
        if not isinstance(path, str) or not isinstance(digest, str) \
                or not _HEX64.match(digest):
            return False, "file_evidence_malformed"
        root_p = Path(root).resolve()
        target = (root_p / path).resolve()
        if root_p not in target.parents and target != root_p:
            return False, "evidence_path_escapes_root"
        if not target.is_file():
            return False, "evidence_file_missing"
        actual = hashlib.sha256(target.read_bytes()).hexdigest()
        if actual != digest:
            return False, "evidence_hash_mismatch"
        return True, "file_hash_verified"
    if kind == "result":
        output, digest = evidence.get("output"), evidence.get("output_sha256")
        if evidence.get("exit_code") != 0:
            return False, "result_exit_code_not_zero"
        if not isinstance(output, str) or not output.strip() \
                or not isinstance(digest, str) or not _HEX64.match(digest):
            return False, "result_evidence_malformed"
        if hashlib.sha256(output.encode()).hexdigest() != digest:
            return False, "result_output_hash_mismatch"
        return True, "result_hash_verified"
    return False, "unknown_evidence_kind_rejected"


# --------------------------------------------------------------------------
# 5. Cancellation during execution prevents done
# --------------------------------------------------------------------------

class Cancelled(Exception):
    pass


@dataclass
class Execution:
    """State machine: pending -> running -> done | failed | cancelled.

    complete() re-checks the cancel flag under the same lock that cancel()
    takes, at the commit point and after evidence verification, so no
    interleaving lets a cancelled run land in done.
    """
    root: str | Path
    state: str = "pending"
    _cancelled: bool = field(default=False, repr=False)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def start(self) -> None:
        with self._lock:
            if self._cancelled:
                self.state = "cancelled"
                raise Cancelled("cancelled_before_start")
            self.state = "running"

    def cancel(self) -> str:
        with self._lock:
            self._cancelled = True
            if self.state in ("pending", "running"):
                self.state = "cancelled"
            return self.state

    @property
    def cancelled(self) -> bool:
        with self._lock:
            return self._cancelled

    def checkpoint(self) -> None:
        """Cooperative stop point for long work."""
        if self.cancelled:
            raise Cancelled("cancelled_during_execution")

    def complete(self, evidence) -> tuple[bool, str]:
        with self._lock:
            if self._cancelled or self.state == "cancelled":
                self.state = "cancelled"
                return False, "cancelled_cannot_be_done"
            if self.state != "running":
                return False, f"not_running:{self.state}"
        ok, reason = verify_evidence(evidence, self.root)
        with self._lock:  # commit point: re-check under lock
            if self._cancelled:
                self.state = "cancelled"
                return False, "cancelled_cannot_be_done"
            if not ok:
                self.state = "failed"
                return False, reason
            self.state = "done"
            return True, reason
