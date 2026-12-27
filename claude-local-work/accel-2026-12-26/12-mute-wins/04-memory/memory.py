"""Mute memory slice: provenance + confidence + ACL, append-only log.

Original local module (synthetic-data prototype, no external dependencies).

Design
------
* Append-only event log (``log.jsonl``): claim / contradiction / resolution /
  status events, hash-chained (each event hashes the previous hash), so
  history cannot be quietly rewritten.
* Every claim carries: source (kind+ref), created date, status, confidence
  (0..1), sensitivity (public<internal<private<secret), owner, explicit
  read-ACL, polarity, and an optional subject/value pair.
* Contradictions are first-class rows: adding a claim whose subject matches
  an active claim but whose value (or polarity) conflicts appends a
  contradiction row and marks both sides ``disputed`` -- neither disappears.
  A resolution is another appended row naming the winner; the loser becomes
  ``superseded`` but its row and the contradiction row stay in the log.
* Recall enforces ACL *and* sensitivity before counting or ranking, so a
  private claim cannot leak through results, counts, or the index:
    - owner: always visible to themselves;
    - secret: owner only, even if listed in the ACL;
    - private: owner + principals explicitly named in the ACL (never ``*``),
      and only with clearance >= private;
    - public/internal: named ACL or ``*``, within the caller's clearance.
* Forget is physical erasure, the one deliberate exception to append-only:
  the claim event is replaced in place by a content-free tombstone, any
  rationale quoting it is scrubbed, the inverted index is rebuilt, and the
  hash chain is recomputed over the redacted log. The erased text, source
  ref and unique tokens are absent from every byte on disk afterwards.
* Corruption tolerance: an unparsable log line is counted and skipped on
  load; the file is never truncated/zeroed and surviving claims stay usable.
* Arabic-aware search: diacritics/tatweel stripped, alef/hamza forms folded,
  teh-marbuta -> heh, alef-maqsura -> yeh, so spelling variants match.
* Distant negation: ``is_command`` treats a negation particle anywhere in
  the clause before an imperative verb as negating it, so a far-away
  "لا ... احذف" is not misread as a delete command.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import unicodedata
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path

SENSITIVITY_RANK = {"public": 0, "internal": 1, "private": 2, "secret": 3}
STATUSES = {"active", "disputed", "superseded", "retracted"}

_AR_DIACRITICS = re.compile(r"[ً-ٰٟـ]")
_AR_FOLD = str.maketrans({
    "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا",
    "ة": "ه", "ى": "ي", "ؤ": "و", "ئ": "ي",
})
# Letters/digits only: Arabic punctuation (، ؛ ؟) must not glue to words,
# otherwise "لا،" never equals the negation "لا" and distant negation breaks.
_TOKEN = re.compile(r"[^\W_]+", re.UNICODE)

NEGATIONS = {"لا", "ما", "لم", "لن", "ليس", "ليست", "مو", "مش", "ابدا", "أبدا", "never", "not", "no", "dont", "don't"}
COMMAND_VERBS = {"احذف", "امسح", "انس", "انسى", "خزن", "احفظ", "تذكر", "delete", "forget", "save", "remember", "erase"}


def normalize(text: str) -> str:
    """Fold Arabic spelling variants + case for search/comparison."""
    text = unicodedata.normalize("NFKC", text or "")
    text = _AR_DIACRITICS.sub("", text)
    text = text.translate(_AR_FOLD)
    return text.lower().strip()


def tokens(text: str) -> list[str]:
    return _TOKEN.findall(normalize(text))


def is_command(text: str) -> bool:
    """True only for an un-negated imperative. A negation anywhere before
    the verb in the same clause (however distant) cancels the command."""
    words = tokens(text)
    for i, w in enumerate(words):
        if w in {normalize(v) for v in COMMAND_VERBS}:
            before = words[:i]
            if any(b in {normalize(n) for n in NEGATIONS} for b in before):
                return False
            return True
    return False


@dataclass
class Claim:
    text: str
    source_kind: str          # e.g. "user", "tool", "document", "inference"
    source_ref: str           # message id / file / url the claim came from
    owner: str
    confidence: float
    sensitivity: str = "internal"
    acl_read: list[str] = field(default_factory=list)
    polarity: int = 1         # +1 asserted, -1 negated (never read as +1)
    subject: str = ""
    value: str = ""
    created_at: str = ""
    id: str = ""
    status: str = "active"

    def validate(self) -> None:
        if not self.text.strip():
            raise ValueError("claim text is required")
        if not self.source_kind.strip() or not self.source_ref.strip():
            raise ValueError("every claim needs a source (kind + ref)")
        if not self.owner.strip():
            raise ValueError("every claim needs an owner")
        if not (0.0 <= float(self.confidence) <= 1.0):
            raise ValueError("confidence must be within 0..1")
        if self.sensitivity not in SENSITIVITY_RANK:
            raise ValueError(f"unknown sensitivity: {self.sensitivity!r}")
        if self.polarity not in (1, -1):
            raise ValueError("polarity must be +1 or -1")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _event_hash(prev: str, body: dict) -> str:
    canonical = json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256((prev + canonical).encode("utf-8")).hexdigest()


class MemoryStore:
    def __init__(self, directory: str | Path):
        self.dir = Path(directory)
        self.dir.mkdir(parents=True, exist_ok=True)
        self.log_path = self.dir / "log.jsonl"
        self.index_path = self.dir / "index.json"
        self.claims: dict[str, Claim] = {}
        self.contradictions: dict[str, dict] = {}
        self.resolutions: list[dict] = []
        self.tombstones: list[dict] = []
        self.corrupt_lines = 0
        self._seq = 0
        self._last_hash = "GENESIS"
        self._load()
        self._rebuild_index()

    # ---------- persistence ----------
    def _load(self) -> None:
        if not self.log_path.exists():
            return
        for line in self.log_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                ev = json.loads(line)
                if not isinstance(ev, dict) or "type" not in ev:
                    raise ValueError("not an event")
            except (json.JSONDecodeError, ValueError):
                # Never zero/truncate on corruption: count, skip, keep rest.
                self.corrupt_lines += 1
                continue
            self._seq = max(self._seq, int(ev.get("seq", 0)))
            self._last_hash = ev.get("hash", self._last_hash)
            self._apply(ev)

    def _apply(self, ev: dict) -> None:
        kind = ev["type"]
        if kind == "claim":
            c = Claim(**ev["claim"])
            self.claims[c.id] = c
        elif kind == "contradiction":
            self.contradictions[ev["id"]] = ev
            for cid in ev["claim_ids"]:
                if cid in self.claims and self.claims[cid].status == "active":
                    self.claims[cid].status = "disputed"
        elif kind == "resolution":
            self.resolutions.append(ev)
            contra = self.contradictions.get(ev["contradiction_id"])
            if contra:
                contra["resolved_by"] = ev["id"]
            if ev["winner_id"] in self.claims:
                self.claims[ev["winner_id"]].status = "active"
            if ev["loser_id"] in self.claims:
                self.claims[ev["loser_id"]].status = "superseded"
        elif kind == "status":
            if ev["claim_id"] in self.claims:
                self.claims[ev["claim_id"]].status = ev["status"]
        elif kind == "forgotten":
            self.tombstones.append(ev)
            self.claims.pop(ev["claim_id"], None)

    def _append(self, body: dict) -> dict:
        self._seq += 1
        body = {"seq": self._seq, "at": _now(), **body}
        body["prev"] = self._last_hash
        body["hash"] = _event_hash(self._last_hash, {k: v for k, v in body.items() if k != "hash"})
        with self.log_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(body, ensure_ascii=False) + "\n")
            fh.flush()
            os.fsync(fh.fileno())
        self._last_hash = body["hash"]
        self._apply(body)
        return body

    def _rebuild_index(self) -> None:
        index: dict[str, list[str]] = {}
        for c in self.claims.values():
            if c.status in ("superseded", "retracted"):
                continue
            for tok in set(tokens(c.text) + tokens(c.subject) + tokens(c.value)):
                index.setdefault(tok, []).append(c.id)
        tmp = self.index_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(index, ensure_ascii=False, sort_keys=True), encoding="utf-8")
        os.replace(tmp, self.index_path)
        self._index = index

    def verify_chain(self) -> tuple[bool, list[int]]:
        prev, bad = "GENESIS", []
        if not self.log_path.exists():
            return True, bad
        for line in self.log_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                ev = json.loads(line)
            except json.JSONDecodeError:
                continue
            expect = _event_hash(prev, {k: v for k, v in ev.items() if k != "hash"})
            if ev.get("prev") != prev or ev.get("hash") != expect:
                bad.append(int(ev.get("seq", -1)))
            prev = ev.get("hash", prev)
        return (not bad), bad

    # ---------- write ----------
    def add(self, claim: Claim) -> Claim:
        claim.validate()
        claim.id = claim.id or uuid.uuid4().hex
        claim.created_at = claim.created_at or _now()
        claim.status = "active"
        self._append({"type": "claim", "claim": asdict(claim)})
        # Contradiction detection against live claims on the same subject.
        if claim.subject:
            for other in list(self.claims.values()):
                if other.id == claim.id or other.status not in ("active", "disputed"):
                    continue
                if normalize(other.subject) != normalize(claim.subject):
                    continue
                value_conflict = (
                    claim.value and other.value
                    and normalize(claim.value) != normalize(other.value)
                )
                polarity_conflict = (
                    normalize(claim.value) == normalize(other.value)
                    and claim.polarity != other.polarity
                )
                if value_conflict or polarity_conflict:
                    pair = sorted([claim.id, other.id])
                    if any(sorted(c["claim_ids"]) == pair for c in self.contradictions.values()):
                        continue
                    self._append({
                        "type": "contradiction",
                        "id": uuid.uuid4().hex,
                        "claim_ids": pair,
                        "subject": claim.subject,
                        "reason": "value conflict" if value_conflict else "polarity conflict",
                    })
        self._rebuild_index()
        return self.claims[claim.id]

    def resolve(self, contradiction_id: str, winner_id: str, resolver: str,
                rationale: str, source_ref: str) -> dict:
        contra = self.contradictions.get(contradiction_id)
        if contra is None:
            raise KeyError("unknown contradiction")
        if contra.get("resolved_by"):
            raise ValueError("contradiction already resolved; append a new claim instead")
        if winner_id not in contra["claim_ids"]:
            raise ValueError("winner must be one of the contradicted claims")
        winner = self.claims[winner_id]
        if resolver != winner.owner:
            raise PermissionError("only the winning claim's owner may resolve")
        if not rationale.strip() or not source_ref.strip():
            raise ValueError("resolution needs rationale + source")
        loser_id = next(cid for cid in contra["claim_ids"] if cid != winner_id)
        ev = self._append({
            "type": "resolution",
            "id": uuid.uuid4().hex,
            "contradiction_id": contradiction_id,
            "winner_id": winner_id,
            "loser_id": loser_id,
            "resolver": resolver,
            "rationale": rationale,
            "source_ref": source_ref,
        })
        self._rebuild_index()
        return ev

    def forget(self, claim_id: str, requester: str) -> bool:
        """Physically erase a claim: log bytes, index tokens, quoted text."""
        claim = self.claims.get(claim_id)
        if claim is None:
            return False
        if requester != claim.owner:
            raise PermissionError("only the owner may forget a claim")
        events: list[dict] = []
        for line in self.log_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                ev = json.loads(line)
            except json.JSONDecodeError:
                continue  # corrupt lines are dropped only during this rewrite
            if ev.get("type") == "claim" and ev["claim"]["id"] == claim_id:
                ev = {"seq": ev["seq"], "at": _now(), "type": "forgotten",
                      "claim_id": claim_id, "by": requester}
            elif ev.get("type") == "resolution" and claim_id in (ev["winner_id"], ev["loser_id"]):
                ev = {**ev, "rationale": "[scrubbed: referenced claim forgotten]",
                      "source_ref": "[scrubbed]"}
            elif ev.get("type") == "status" and ev.get("claim_id") == claim_id:
                continue
            events.append(ev)
        # Re-chain hashes over the redacted log and rewrite atomically.
        prev, lines = "GENESIS", []
        for ev in events:
            ev = {k: v for k, v in ev.items() if k not in ("hash", "prev")}
            ev["prev"] = prev
            ev["hash"] = _event_hash(prev, ev)
            prev = ev["hash"]
            lines.append(json.dumps(ev, ensure_ascii=False))
        tmp = self.log_path.with_suffix(".tmp")
        tmp.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
        os.replace(tmp, self.log_path)
        # Reload state from the redacted log, then rebuild the index.
        self.claims, self.contradictions, self.resolutions, self.tombstones = {}, {}, [], []
        self.corrupt_lines, self._seq, self._last_hash = 0, 0, "GENESIS"
        self._load()
        self._rebuild_index()
        return claim_id not in self.claims

    # ---------- read ----------
    @staticmethod
    def _visible(claim: Claim, principal: str, clearance: str) -> bool:
        if principal == claim.owner:
            return True
        rank = SENSITIVITY_RANK[claim.sensitivity]
        if claim.sensitivity == "secret":
            return False  # owner only, ACL cannot widen secret
        if rank > SENSITIVITY_RANK[clearance]:
            return False
        if claim.sensitivity == "private":
            return principal in claim.acl_read  # explicit names only, never "*"
        return principal in claim.acl_read or "*" in claim.acl_read

    def recall(self, query: str, principal: str, clearance: str = "internal",
               include_superseded: bool = False, limit: int = 20) -> list[dict]:
        if clearance not in SENSITIVITY_RANK:
            raise ValueError(f"unknown clearance: {clearance!r}")
        q_tokens = set(tokens(query))
        scored: list[tuple[float, Claim]] = []
        for c in self.claims.values():
            if c.status in ("superseded", "retracted") and not include_superseded:
                continue
            if not self._visible(c, principal, clearance):
                continue  # filtered before counting/ranking: no leak channel
            c_tokens = set(tokens(c.text) + tokens(c.subject) + tokens(c.value))
            overlap = len(q_tokens & c_tokens)
            if q_tokens and overlap == 0:
                continue
            scored.append((overlap + float(c.confidence), c))
        scored.sort(key=lambda pair: (-pair[0], pair[1].created_at))
        results = []
        for score, c in scored[:limit]:
            row = asdict(c)
            row["score"] = round(score, 3)
            row["contradiction_ids"] = [
                cid for cid, contra in self.contradictions.items()
                if c.id in contra["claim_ids"]
            ]
            results.append(row)
        return results
