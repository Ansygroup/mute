#!/usr/bin/env python3
"""Zero slice: lifetime-separated context with Arabic tokenisation fix.

Original synthetic prototype. No copied code, no real user data.
Lifetimes:
  - persistent: long-term facts; entry ONLY via explicit consent promotion
                (or direct persistent write flagged consent=True).
  - transient:  session facts with TTL; expire, cleared on session end,
                NEVER auto-promoted.
Retrieval merges both stores but tags provenance and drops expired items.
"""
import math
import re
import time
import unicodedata
from collections import Counter

# --- Arabic normalisation (the fix: [a-z0-9]+ yielded 0 tokens on Arabic) ---
_DIACRITICS = re.compile(r"[\u064b-\u0652\u0670\u0640]")  # harakat + tatweel
_TOKEN = re.compile(r"[^\W_]+", re.UNICODE)  # Unicode letters/digits, incl. Arabic
_FOLDS = str.maketrans({
    "إ": "ا", "أ": "ا", "آ": "ا", "ٱ": "ا",
    "ة": "ه", "ى": "ي", "ؤ": "و", "ئ": "ي",
})
_PREFIXES = ("وال", "بال", "كال", "فال", "لل", "ال", "و", "ب", "ل", "ك", "ف")
_SUFFIXES = ("هما", "كما", "ها", "هم", "هن", "كم", "نا", "ني", "ين", "ون", "ات", "ان", "ه", "ي")

# Small synonym bridge: variant -> canonical. Deliberately tiny; anything
# outside it is expected to fail (measured honestly, not hidden).
_SYNONYMS = {
    "يحب": "يفضل", "يعشق": "يفضل", "يريد": "يطلب", "يحتاج": "يطلب",
    "سريع": "عاجل", "فوري": "عاجل", "كبير": "ضخم", "صغير": "مصغر",
    "بيت": "منزل", "دار": "منزل", "شغل": "عمل", "وظيفه": "عمل",
    "فلوس": "مال", "نقود": "مال", "عربيه": "سياره", "جوال": "هاتف",
    "موبايل": "هاتف", "لابتوب": "حاسوب", "كمبيوتر": "حاسوب",
}
_STOP = {"في", "من", "الي", "على", "عن", "ان", "ما", "لا", "هو", "هي", "مع", "بعد", "قبل", "عند", "لدى", "ذو", "كل", "اي"}


def _stem(tok: str) -> str:
    for p in _PREFIXES:
        if tok.startswith(p) and len(tok) - len(p) >= 3:
            tok = tok[len(p):]
            break
    for s in _SUFFIXES:
        if tok.endswith(s) and len(tok) - len(s) >= 3:
            tok = tok[: -len(s)]
            break
    return tok


def tokenize(text: str) -> list[str]:
    """Unicode tokenisation + folds + light stemming + synonym bridge."""
    text = unicodedata.normalize("NFKC", text).lower()
    text = _DIACRITICS.sub("", text).translate(_FOLDS)
    out = []
    for raw in _TOKEN.findall(text):
        tok = _stem(raw)
        tok = _SYNONYMS.get(tok, tok)
        if tok and tok not in _STOP and len(tok) > 1:
            out.append(tok)
    return out


def legacy_tokenize(text: str) -> list[str]:
    """The old bug, kept only as a regression denominator."""
    return re.findall(r"[a-z0-9]+", text.lower())


class Entry:
    __slots__ = ("id", "text", "lifetime", "expires_at", "tokens", "consent")

    def __init__(self, eid, text, lifetime, expires_at=None, consent=False):
        self.id, self.text, self.lifetime = eid, text, lifetime
        self.expires_at, self.consent = expires_at, consent
        self.tokens = Counter(tokenize(text))


class ContextStore:
    def __init__(self, clock=time.time):
        self.clock = clock
        self.persistent: dict[str, Entry] = {}
        self.transient: dict[str, Entry] = {}
        self._seq = 0

    def _next_id(self, prefix):
        self._seq += 1
        return f"{prefix}{self._seq}"

    def add_transient(self, text: str, ttl_seconds: float = 3600) -> str:
        eid = self._next_id("t")
        self.transient[eid] = Entry(eid, text, "transient",
                                     expires_at=self.clock() + ttl_seconds)
        return eid

    def add_persistent(self, text: str, consent: bool) -> str | None:
        """Direct persistent write is consent-gated, fail-closed."""
        if consent is not True:
            return None
        eid = self._next_id("p")
        self.persistent[eid] = Entry(eid, text, "persistent", consent=True)
        return eid

    def promote(self, transient_id: str, consent: bool) -> str | None:
        """Transient -> persistent only with explicit consent. No auto-promotion."""
        if consent is not True:
            return None
        src = self.transient.get(transient_id)
        if src is None or self._expired(src):
            return None
        return self.add_persistent(src.text, consent=True)

    def _expired(self, e: Entry) -> bool:
        return e.expires_at is not None and self.clock() >= e.expires_at

    def end_session(self) -> int:
        n = len(self.transient)
        self.transient.clear()
        return n

    def _live(self) -> list[Entry]:
        return list(self.persistent.values()) + \
            [e for e in self.transient.values() if not self._expired(e)]

    def search(self, query: str, k: int = 5) -> list[dict]:
        q = Counter(tokenize(query))
        if not q:
            return []
        live = self._live()
        df = Counter()
        for e in live:
            df.update(set(e.tokens))
        n = max(len(live), 1)
        scored = []
        for e in live:
            score = 0.0
            for tok, qc in q.items():
                if tok in e.tokens:
                    idf = math.log(1 + n / (1 + df[tok]))
                    score += qc * (1 + math.log(e.tokens[tok])) * idf
            if score > 0:
                scored.append((score, e))
        scored.sort(key=lambda x: (-x[0], x[1].id))
        return [{"id": e.id, "text": e.text, "lifetime": e.lifetime,
                 "score": round(s, 4)} for s, e in scored[:k]]

    def pack(self, query: str, k: int = 5, max_bytes: int = 1200) -> dict:
        """Context pack: top-k hits under a byte budget, provenance-tagged."""
        hits, used = [], 0
        for h in self.search(query, k=k):
            line = f"[{h['lifetime']}] {h['text']}"
            b = len(line.encode("utf-8"))
            if used + b > max_bytes and hits:
                break
            hits.append(line)
            used += b
        return {"text": "\n".join(hits), "bytes": used, "hits": len(hits)}
