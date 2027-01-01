#!/usr/bin/env python3
"""Zero decision pipeline: one product step wiring the prototypes.

Original adapter code only. It imports (never copies) the sibling modules:
  ../zero-screen-diff/screen_patch_diff.py  -> vision-needed gate
  ../zero-moe-router/zero_moe_router.py     -> shared + <=2 specialists
  ../zero-sync/zero_sync.py                 -> persisted graph + delta sync
  ../zero-arabic-router/zero_arabic_router.py -> Arabic normalisation,
     Gulf/Egyptian/MSA/Arabizi routing hint + Gulf instant ack
  ../zero-blood-resident/resident_shell.py  -> resident Blood decision
     process (global, all languages/scripts; Arabic is one strength,
     not the identity) behind its Python safety shell/supervisor: one
     warm process per pipeline, JSON Lines, bounded 100 ms timeout,
     restart budget, exact fallback -- no spawn-per-decision

Blood adapter rules (additive / raise-only, like the Arabic adapter):
  * Consulted for every non-empty text, but only AFTER the instant ack
    is stamped, so ack-first and ack latency are unchanged. The ack
    itself is unchanged (English interface; Gulf Arabic ack only via
    the Arabic router, as before).
  * Only a validated hint with engine == "blood-resident" is applied
    (legacy injected hints may still say "blood"). The
    Python safety shell already vetoes secret/danger words and falls
    back internally on a missing/failing/timing-out binary or invalid
    Blood output; at this layer a shell-fallback result, an adapter
    error, or a malformed hint is NOT applied and the decision is
    exactly the pre-Blood pipeline's, flagged in `blood_core` (and in
    `experts.input_warnings` for errors/malformed hints). Trade-off,
    stated plainly: with no Blood binary there is also no Blood
    block/ask_confirm -- behaviour is the old pipeline's, no better
    and no worse.
  * Its score may only ADD or RAISE the one derivative specialist's
    score; the moe router still enforces <=2 specialists and the RAM /
    battery / thermal budgets. It never lowers a score, never loads
    anything itself, and its normalised text is never carried into
    the trace.
  * Safety is raise-only: action "block" forbids provider send,
    escalation, sync preparation and remembering the text;
    "ask_confirm" (or danger >= 2) requires confirmation and holds
    escalation; privacy >= 2 forbids provider send and escalation;
    "escalate_big" may only raise escalation want. A Blood hint can
    never clear private/sticky-private, offline, budget or existing
    escalation rules -- those are all applied after / above it.

Arabic adapter rules (additive; the English path is unchanged):
  * The Arabic router is consulted only for Arabic-script text, or for
    Latin-script text its own dialect hint calls Arabizi. Plain English
    never reaches it, so English ack/scores/escalation are byte-identical
    to the pre-integration pipeline.
  * Its hint may only ADD or RAISE a specialist score (primary and
    secondary only) before the moe router decides; the moe router still
    enforces the <=2-specialist, RAM, battery and thermal budgets, so a
    hint can never load a third specialist or bypass a budget.
  * Its escalation hint may only RAISE `want`; it never clears an
    existing escalation, and private-screen / offline rules still block
    or defer afterwards. Vision, provider and sync rules are untouched.
  * Fail-safe: import failure, a router exception, or a malformed hint
    falls back to the exact pre-integration behaviour and is flagged in
    the trace (`arabic.error` + `experts.input_warnings`), never silent.

Per input event it returns an ordered decision trace:
  1. instant acknowledgement (shared "core" expert, emitted first;
     Gulf Arabic ack from the Arabic router when Arabic is detected)
  2. vision needed / skipped + reason (private tiles => no vision for a
     private-only change, and never any provider send when private
     rectangles are present)
  3. experts selected under device / battery / thermal budgets
  4. escalate to big Zero yes/no + reason (offline/private defer/block)
  5. sync delta allowed + bytes, or blocked (consent fail-closed)

This decides; it does not generate answers, run a model, capture a real
screen, or talk to a network. Zero is the only visible model name used.
"""
import hashlib
import math
import os
import re
import sys
import time

_HERE = os.path.dirname(os.path.abspath(__file__))
for _sibling in ("zero-screen-diff", "zero-moe-router", "zero-sync",
                 "zero-arabic-router", "zero-blood-resident"):
    _p = os.path.join(os.path.dirname(_HERE), _sibling)
    if _p not in sys.path:
        sys.path.insert(0, _p)

from screen_patch_diff import ScreenPatchDiffer          # noqa: E402
from zero_moe_router import MoeRouter, SPECIALISTS, SHARED, LOAD_ALL_MB  # noqa: E402
from zero_sync import GraphStore, Consent, prepare_delta  # noqa: E402

# The Arabic router is an additive hint source, never a hard dependency:
# if it cannot even be imported, the pipeline keeps its exact previous
# behaviour and flags the degradation in every trace instead of crashing.
try:
    from zero_arabic_router import ArabicRouter          # noqa: E402
    _ARABIC_IMPORT_ERROR = None
except Exception as _exc:  # noqa: BLE001 - fail-safe by design, see above
    ArabicRouter = None
    _ARABIC_IMPORT_ERROR = type(_exc).__name__

# Same fail-safe pattern for the resident Blood lane: it is a fast hint
# source behind its Python safety shell/supervisor, never a hard
# dependency. Importing it spawns nothing; the resident process starts
# lazily on the first decision (after the ack) and stays warm for the
# pipeline's lifetime. close() shuts it down (bounded, reaped).
try:
    from resident_shell import ResidentBlood as _ResidentBlood  # noqa: E402
    _BLOOD_IMPORT_ERROR = None
except Exception as _exc:  # noqa: BLE001 - fail-safe by design, see above
    _ResidentBlood = None
    _BLOOD_IMPORT_ERROR = type(_exc).__name__

__all__ = ["ZeroPipeline", "classify_text", "LOAD_ALL_MB", "SPECIALISTS", "SHARED"]


def _close_pipes(proc):
    """Close a dead resident's pipe objects (the shell reaps the child
    but leaves pipes open; without this, restarts leak fds)."""
    if proc is None:
        return
    for stream in (proc.stdin, proc.stdout):
        try:
            if stream is not None and not stream.closed:
                stream.close()
        except Exception:  # noqa: BLE001 - best-effort cleanup
            pass


if _ResidentBlood is not None:
    class _PipelineResident(_ResidentBlood):
        """Resident supervisor + pipe cleanup on every kill/close,
        including a resident spawned and killed within one request."""

        def _kill(self):
            proc = self._proc
            super()._kill()
            _close_pipes(proc)

        def close(self):
            proc = self._proc
            super().close()
            _close_pipes(proc)
else:
    _PipelineResident = None

# Small original keyword evidence table (English + Arabic). This is a
# routing hint for the prototypes, not language understanding: a real
# Zero replaces it. Specialist names match the router / graph tags 1:1.
_KEYWORDS = {
    "code": "code bug debug python rust compile refactor function api error "
            "كود برمجة خطأ بايثون دالة تصحيح برنامج".split(),
    "security": "security password phishing malware encrypt audit threat leak "
                "أمان كلمة-المرور اختراق تشفير تسريب حماية".split(),
    "media": "video image photo audio clip transcribe voice pdf "
             "فيديو صورة صوت مقطع ترجمة-مرئية".split(),
    "game": "game level player quest enemy sprite "
            "لعبة مستوى لاعب عدو".split(),
    "research": "research paper study evidence benchmark compare survey "
                "بحث دراسة مقارنة دليل مصدر".split(),
    "creative": "design logo poster story poem brand layout colour color "
                "تصميم شعار قصة ملصق ألوان".split(),
    "phone": "phone screen tap notification battery wake device ios android "
             "هاتف شاشة بطارية إشعار جهاز جوال".split(),
    "data": "table chart csv spreadsheet statistics database dataset graph "
            "جدول بيانات رسم-بياني إحصاء قاعدة-بيانات".split(),
}
_ARABIC = re.compile(r"[\u0600-\u06FF]")
_WORD = re.compile(r"[^\W_]+(?:-[^\W_]+)?", re.UNICODE)


def classify_text(text):
    """Keyword evidence -> {specialist: 0..1}. Arabic and English."""
    words = [w.lower() for w in _WORD.findall(text or "")]
    word_set = set(words)
    scores = {}
    for name, keys in _KEYWORDS.items():
        hits = sum(1 for k in keys if k in word_set)
        if hits:
            scores[name] = round(min(0.95, 0.55 + 0.20 * hits), 3)
    return scores


def _complexity(text, scores, vision_needed):
    words = len((text or "").split())
    c = 0.25 + min(0.35, words / 120.0) + 0.12 * max(0, len(scores) - 1)
    if vision_needed:
        c += 0.15
    return round(min(1.0, c), 3)


def _finite_number(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) \
        and math.isfinite(x)


def _validate_arabic_hint(hint):
    """Defensively validate an Arabic-router result before trusting it.

    Anything malformed (unknown derivative, NaN confidence, empty ack,
    non-bool escalation, ...) raises ValueError so the caller fails safe
    to the pre-integration pipeline instead of acting on garbage.
    Returns a cleaned copy; the router's normalised text / matched
    keywords are deliberately NOT carried into the trace (the trace never
    echoes user text).
    """
    if not isinstance(hint, dict):
        raise ValueError("arabic hint is not a dict")
    primary = hint.get("primary")
    secondary = hint.get("secondary")
    if primary not in SPECIALISTS and primary != "core":
        raise ValueError("arabic hint primary unknown")
    if secondary is not None and secondary not in SPECIALISTS \
            and secondary != "core":
        raise ValueError("arabic hint secondary unknown")
    confidence = hint.get("confidence")
    if not _finite_number(confidence) or not 0.0 <= confidence <= 1.0:
        raise ValueError("arabic hint confidence invalid")
    scores = hint.get("scores")
    if not isinstance(scores, dict) or any(
            name not in SPECIALISTS and name != "core"
            or not _finite_number(val) or val < 0
            for name, val in scores.items()):
        raise ValueError("arabic hint scores invalid")
    ack = hint.get("ack")
    if not isinstance(ack, str) or not ack.strip():
        raise ValueError("arabic hint ack invalid")
    if not isinstance(hint.get("escalate_big"), bool):
        raise ValueError("arabic hint escalate_big invalid")
    reasons = hint.get("escalation_reasons") or []
    if not isinstance(reasons, (list, tuple)) or any(
            not isinstance(r, str) for r in reasons):
        raise ValueError("arabic hint escalation_reasons invalid")
    dialect = hint.get("dialect_hint")
    if not isinstance(dialect, str) or not dialect:
        raise ValueError("arabic hint dialect_hint invalid")
    # Map the router's weighted evidence onto the pipeline's 0..1 score
    # scale: primary gets the router confidence, secondary scales by its
    # share of the top evidence. Primary/secondary only -- a low third
    # score must not sneak a specialist past the moe router's judgement.
    top = max(scores.values(), default=0.0)
    merged = {}
    for name in (primary, secondary):
        if name in SPECIALISTS and top > 0 and scores.get(name, 0.0) > 0:
            merged[name] = round(min(0.95, confidence * scores[name] / top), 3)
    return {"primary": primary, "secondary": secondary,
            "confidence": round(float(confidence), 3),
            "dialect_hint": dialect, "ack": ack,
            "escalate_big": hint["escalate_big"],
            "escalation_reasons": list(reasons),
            "merged_scores": merged}


_BLOOD_INTENTS = {"ask", "create", "fix", "search", "control", "delete",
                  "pay", "send", "chat"}
_BLOOD_ACTIONS = {"answer", "ask_confirm", "block", "escalate_big"}


def _validate_blood_hint(hint):
    """Defensively validate a Blood adapter hint before trusting it.

    Strict v1 contract: known derivative/intent/action, danger and
    privacy ints in 0..3 (bool is not an int here), confidence finite
    in 0..1, and scores exactly {derivative: confidence} for a
    specialist or {} for core -- a hint naming extra specialists or a
    score above its own confidence is malformed, not evidence.
    Anything else raises ValueError so the caller fails safe to the
    pre-Blood pipeline. The adapter's normalised user text is
    deliberately NOT carried over (the trace never echoes user text).
    Caller must already have checked applied/engine; this validates an
    engine == "blood" hint only.
    """
    if not isinstance(hint, dict):
        raise ValueError("blood hint is not a dict")
    derivative = hint.get("derivative")
    if derivative not in SPECIALISTS and derivative != "core":
        raise ValueError("blood hint derivative unknown")
    if hint.get("intent") not in _BLOOD_INTENTS:
        raise ValueError("blood hint intent unknown")
    if hint.get("action") not in _BLOOD_ACTIONS:
        raise ValueError("blood hint action unknown")
    for field in ("danger", "privacy"):
        val = hint.get(field)
        if not isinstance(val, int) or isinstance(val, bool) \
                or not 0 <= val <= 3:
            raise ValueError("blood hint %s invalid" % field)
    confidence = hint.get("confidence")
    if not _finite_number(confidence) or not 0.0 <= confidence <= 1.0:
        raise ValueError("blood hint confidence invalid")
    scores = hint.get("scores")
    if not isinstance(scores, dict):
        raise ValueError("blood hint scores invalid")
    expected = {} if derivative == "core" else {derivative: confidence}
    if set(scores) != set(expected) or any(
            not _finite_number(val) or not 0.0 <= val <= 1.0
            or abs(val - expected[name]) > 1e-9
            for name, val in scores.items()):
        raise ValueError("blood hint scores inconsistent")
    ack_key = hint.get("ack_key")
    if ack_key is not None and not (
            isinstance(ack_key, str)
            and re.fullmatch(r"ack\.[a-z_]+", ack_key)):
        raise ValueError("blood hint ack_key invalid")
    seq = hint.get("seq")
    if seq is not None and not (
            isinstance(seq, int) and not isinstance(seq, bool) and seq >= 1):
        raise ValueError("blood hint seq invalid")
    return {"derivative": derivative, "intent": hint["intent"],
            "ack_key": ack_key, "seq": seq,
            "action": hint["action"], "danger": hint["danger"],
            "privacy": hint["privacy"],
            "confidence": round(float(confidence), 3),
            "merged_scores": {name: round(float(val), 3)
                              for name, val in scores.items()}}


class ZeroPipeline:
    """One Zero process on one device: differ + router + graph store."""

    def __init__(self, device="iphone11_4gb", store_path=":memory:",
                 ram_budget_mb=None, arabic_router=None,
                 blood_hint_fn=None, blood_binary=None,
                 blood_timeout_s=0.100):
        # arabic_router: None = build the sibling ArabicRouter (fail-safe
        # if unavailable), an object = inject it, False = disable the
        # Arabic adapter entirely (pre-integration behaviour).
        # blood_hint_fn: None = resident Blood process via the sibling
        # resident_shell (fail-safe if unavailable), a callable
        # (text, device=...) = inject it (tests/legacy), False =
        # disable the Blood lane entirely (pre-Blood behaviour).
        # blood_binary overrides the resident binary path (e.g. a
        # missing/fake path proves the fallback); blood_timeout_s is
        # the bounded per-decision resident timeout.
        self.device = device
        self.differ = ScreenPatchDiffer()
        # Invalid RAM budget (NaN/inf/bool/text/below shared) must never
        # read as unlimited: fall back to the bounded device profile.
        self.config_warnings = []
        try:
            self.router = MoeRouter(device, ram_budget_mb=ram_budget_mb)
        except (ValueError, TypeError):
            self.router = MoeRouter(device)  # unknown device still raises
            self.config_warnings.append(
                "ram_budget_invalid_fell_back_to_device_profile")
        self.store = GraphStore(store_path)
        self.events = 0
        self._arabic_disabled = arabic_router is False
        self._arabic_unavailable = None
        if self._arabic_disabled:
            self.arabic_router = None
        elif arabic_router is not None:
            self.arabic_router = arabic_router
        elif ArabicRouter is None:
            self.arabic_router = None
            self._arabic_unavailable = _ARABIC_IMPORT_ERROR or "ImportError"
        else:
            try:
                self.arabic_router = ArabicRouter()
            except Exception as exc:  # noqa: BLE001 - fail-safe, flagged
                self.arabic_router = None
                self._arabic_unavailable = type(exc).__name__
        if self._arabic_unavailable:
            self.config_warnings.append(
                "arabic_router_unavailable_failsafe:"
                + self._arabic_unavailable)
        self._blood_disabled = blood_hint_fn is False
        self._blood_binary = blood_binary
        self._blood_unavailable = None
        self._closed = False
        self._resident = None
        # Resident generation: 1 for the first resident, +1 per
        # reload_blood(). `seq` restarts at 1 in each epoch, so a
        # consumer must key ordering on (epoch, seq), never seq alone.
        self._blood_epoch = 0
        if not _finite_number(blood_timeout_s) \
                or not 0.005 <= float(blood_timeout_s) <= 2.0:
            blood_timeout_s = 0.100
            self.config_warnings.append(
                "blood_timeout_invalid_fell_back_to_100ms")
        self._blood_timeout_s = float(blood_timeout_s)
        if self._blood_disabled:
            self.blood_hint_fn = None
        elif blood_hint_fn is not None:
            self.blood_hint_fn = blood_hint_fn
        elif _ResidentBlood is None:
            self.blood_hint_fn = None
            self._blood_unavailable = _BLOOD_IMPORT_ERROR or "ImportError"
        else:
            # Supervisor object only; no process until first decision.
            self.blood_hint_fn = None
            self._resident = _PipelineResident(
                binary=blood_binary, timeout_s=self._blood_timeout_s)
            self._blood_epoch = 1
        if self._blood_unavailable:
            self.config_warnings.append(
                "blood_core_unavailable_failsafe:"
                + self._blood_unavailable)

    def _arabic_hint(self, text):
        """Arabic routing hint for one event, or (None, info) fail-safe.

        Only Arabic-script text, or Latin text the router's own dialect
        hint calls Arabizi, reaches route(); plain English returns
        not-applied without touching the router, so the English path is
        unchanged. Any error/malformed result returns not-applied with
        `error` flagged -- the caller then runs the exact old pipeline.
        """
        info = {"applied": False, "dialect_hint": None, "primary": None,
                "secondary": None, "confidence": None,
                "escalate_hint": False, "escalation_reasons": [],
                "merged_scores": {}, "error": None, "reason": None}
        if not text:
            info["reason"] = "empty_text"
            return None, info
        if self._arabic_disabled:
            info["reason"] = "arabic_router_disabled"
            return None, info
        if self.arabic_router is None:
            info["error"] = ("arabic_router_unavailable_failsafe:"
                             + str(self._arabic_unavailable))
            info["reason"] = "arabic_router_unavailable_existing_pipeline"
            return None, info
        try:
            if not _ARABIC.search(text):
                # Latin script: only Arabizi (per the router's own
                # detection, no duplicated marker table) gets a hint.
                dialect = self.arabic_router.dialect_hint(text)
                if dialect != "arabizi":
                    info["dialect_hint"] = dialect
                    info["reason"] = "not_arabic_english_path_unchanged"
                    return None, info
            hint = _validate_arabic_hint(self.arabic_router.route(text))
        except Exception as exc:  # noqa: BLE001 - fail-safe, flagged below
            info["error"] = ("arabic_router_error_failsafe:"
                             + type(exc).__name__)
            info["reason"] = "arabic_router_error_existing_pipeline"
            return None, info
        info.update({"applied": True, "dialect_hint": hint["dialect_hint"],
                     "primary": hint["primary"],
                     "secondary": hint["secondary"],
                     "confidence": hint["confidence"],
                     "escalate_hint": hint["escalate_big"],
                     "escalation_reasons": hint["escalation_reasons"],
                     "merged_scores": dict(hint["merged_scores"]),
                     "reason": "arabic_hint_applied"})
        return hint, info

    def _blood_device(self):
        d = str(self.device).lower()
        if any(k in d for k in ("iphone", "android", "phone")):
            return "phone"
        if any(k in d for k in ("laptop", "mac", "windows", "linux")):
            return "laptop"
        return "unknown"

    def _resident_hint(self, text, modality):
        """One decision from the warm resident, in pipeline hint shape.

        The resident shell has already validated Blood's line, applied
        its secret/danger veto above Blood, and substituted its Python
        fallback on missing/garbage/timeout/dead resident (restarting
        it within budget for the next request). Normalised user text
        is dropped here, never traced.
        """
        d = self._resident.decide(
            {"v": 1, "id": "pipeline-%d" % self.events,
             "text": text[:4000], "device": self._blood_device(),
             "modality": modality, "kind": "decide"})
        conf = d["confidence"] / 100.0
        return {"applied": True, "source": "blood_resident",
                "derivative": d["derivative"], "intent": d["intent"],
                "danger": d["danger"], "privacy": d["privacy"],
                "action": d["action"], "confidence": conf,
                "engine": d["engine"], "ack_key": d.get("ack_key"),
                "seq": d.get("seq"),
                "scores": {} if d["derivative"] == "core"
                else {d["derivative"]: conf}}

    def blood_stats(self):
        """Resident supervisor stats snapshot, or None if not resident."""
        return dict(self._resident.stats) if self._resident else None

    @property
    def blood_pid(self):
        return self._resident.pid if self._resident else None

    @property
    def blood_epoch(self):
        return self._blood_epoch

    def reload_blood(self, binary=None):
        """Reload the resident Blood lane in place (update path).

        Closes the current resident supervisor (bounded, reaped) and
        installs a fresh one, optionally pointing at a new binary, so
        an updated Blood build is picked up without restarting the
        pipeline or losing its graph/screen state. The new resident
        spawns lazily on the next decision; `blood_epoch` increments
        and `seq` restarts at 1 in the new epoch. Returns the new
        epoch, or None when there is no resident lane to reload
        (disabled, injected hint fn, unavailable, or closed) -- in
        which case nothing changes."""
        if self._closed or self._resident is None:
            return None
        old = self._resident
        self._resident = None
        try:
            old.close()
        except Exception:  # noqa: BLE001 - reload must not hang/raise
            pass
        if binary is not None:
            self._blood_binary = binary
        self._resident = _PipelineResident(
            binary=self._blood_binary, timeout_s=self._blood_timeout_s)
        self._blood_epoch += 1
        return self._blood_epoch

    def _blood_hint(self, text, modality="text"):
        """Resident Blood hint for one event, or (None, info) fail-safe.

        Global: every non-empty text is consulted, whatever its
        language or script. Only a validated engine ==
        "blood-resident" hint is applied (injected legacy hints may
        say "blood"). A shell-fallback result (resident missing /
        garbage / timed out / died -- the Python safety shell has
        already discarded the bad Blood output and restarted or
        budgeted the resident), an error or a malformed hint returns
        not-applied, and the caller then runs the exact pre-Blood
        pipeline for that event. Errors and malformed hints are
        flagged in `error`; the expected fallback/disabled paths are
        flagged in `reason`/`engine` only, so the decision fields
        stay byte-identical to the pre-Blood pipeline.
        """
        info = {"applied": False, "derivative": None, "intent": None,
                "danger": None, "privacy": None, "action": None,
                "confidence": None, "engine": None, "ack_key": None,
                "seq": None, "epoch": self._blood_epoch,
                "modality": modality, "merged_scores": {},
                "needs_confirmation": False, "escalation_blocked": False,
                "provider_blocked": False, "sync_blocked": False,
                "error": None, "reason": None}
        if not text or not isinstance(text, str) or not text.strip():
            info["reason"] = "empty_text"
            return None, info
        if self._blood_disabled:
            info["reason"] = "blood_core_disabled"
            return None, info
        if self._closed:
            info["reason"] = "pipeline_closed"
            return None, info
        if self.blood_hint_fn is None and self._resident is None:
            info["error"] = ("blood_core_unavailable_failsafe:"
                             + str(self._blood_unavailable))
            info["reason"] = "blood_core_unavailable_existing_pipeline"
            return None, info
        try:
            if self._resident is not None:
                raw = self._resident_hint(text, modality)
            else:
                raw = self.blood_hint_fn(text, device=self.device)
            if not isinstance(raw, dict) \
                    or not isinstance(raw.get("applied"), bool):
                raise ValueError("blood hint applied invalid")
            engine = raw.get("engine")
            info["engine"] = engine if isinstance(engine, str) else None
            if not raw["applied"]:
                reason = raw.get("reason")
                if isinstance(reason, str) \
                        and re.fullmatch(r"[a-z0-9_:]+", reason):
                    info["reason"] = reason
                    if reason.startswith("blood_error"):
                        info["error"] = ("blood_core_error_failsafe:"
                                         + reason.split(":", 1)[-1])
                else:
                    info["reason"] = "blood_core_not_applied"
                return None, info
            if engine == "fallback":
                # Safety shell wins over the missing/failed Blood
                # binary; pipeline decision stays exactly pre-Blood.
                info["reason"] = ("blood_binary_unavailable_shell_"
                                  "fallback_existing_pipeline")
                return None, info
            if engine not in ("blood", "blood-resident"):
                raise ValueError("blood hint engine unknown")
            hint = _validate_blood_hint(raw)
        except Exception as exc:  # noqa: BLE001 - fail-safe, flagged below
            info["error"] = ("blood_core_error_failsafe:"
                             + type(exc).__name__)
            info["reason"] = "blood_core_error_existing_pipeline"
            return None, info
        # Raise-only safety derivation, in Python, above Blood: a hint
        # whose action understates its own danger still confirms.
        # Block supersedes confirmation: a secret is removed, never
        # confirmed-then-proceeded with.
        needs_confirmation = hint["action"] != "block" and (
            hint["action"] == "ask_confirm" or hint["danger"] >= 2)
        provider_blocked = hint["action"] == "block" \
            or hint["privacy"] >= 2
        info.update({"applied": True, "derivative": hint["derivative"],
                     "intent": hint["intent"], "danger": hint["danger"],
                     "privacy": hint["privacy"], "action": hint["action"],
                     "confidence": hint["confidence"],
                     "ack_key": hint["ack_key"], "seq": hint["seq"],
                     "merged_scores": dict(hint["merged_scores"]),
                     "needs_confirmation": needs_confirmation,
                     "escalation_blocked": provider_blocked,
                     "provider_blocked": provider_blocked,
                     "sync_blocked": hint["action"] == "block",
                     "reason": "blood_hint_applied"})
        return hint, info

    def close(self):
        """Idempotent, bounded: resident shutdown (shell caps its waits
        and reaps the child -- no zombie, no hang), then the store.
        A resident failure never prevents the store closing."""
        if self._closed:
            return
        self._closed = True
        try:
            if self._resident is not None:
                self._resident.close()
        except Exception:  # noqa: BLE001 - close must not hang/raise
            pass
        finally:
            self.store.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def remember(self, text, tags=(), conf=0.9):
        """Store a local document in the graph (local only; sync still
        needs consent and only ever exports aggregates/prototypes)."""
        doc_id = "doc-" + hashlib.sha256(
            (text + str(self.events)).encode()).hexdigest()[:16]
        return self.store.add_document(doc_id, (text or "")[:80], text,
                                       tags=tags, conf=conf)

    def prime_screen(self, frame, width, height, tree_text=None,
                     private_rects=None):
        """Establish the vision reference frame (e.g. at app start)."""
        return self.differ.observe(frame, width, height, tree_text=tree_text,
                                   private_rects=private_rects)

    def decide(self, text="", frame=None, width=0, height=0, tree_text=None,
               tree_reliable=True, private_rects=None, battery_pct=100,
               charging=False, thermal="nominal", online=True,
               consent=None, complexity=None, remember=False,
               modality="text", on_ack=None):
        """Run one event through all five steps, in order. Returns trace.

        `on_ack`, when given, is called with a copy of the ack dict
        immediately after step 1 is stamped and before any heavy step
        (Blood/vision/routing), so a caller can show/speak the instant
        acknowledgement while the decision is still being made instead
        of waiting for the full trace. A raising callback never breaks
        the decision; it is flagged in experts.input_warnings."""
        t0 = time.perf_counter()
        self.events += 1
        steps = []

        def stamp(name, started, detail):
            steps.append({"seq": len(steps) + 1, "step": name,
                          "at_ms": round((started - t0) * 1000, 3),
                          "took_ms": round((time.perf_counter() - started) * 1000, 3),
                          **detail})

        # 1) Instant acknowledgement FIRST, from the always-resident
        #    shared expert, before vision/routing/sync work begins.
        #    Arabic/Arabizi text gets the Arabic router's Gulf ack (its
        #    route call is part of this step, so ack_latency_ms honestly
        #    includes it); English and every fail-safe path keep the
        #    exact pre-integration ack.
        s = time.perf_counter()
        arabic_hint, arabic_info = self._arabic_hint(text or "")
        arabic = bool(_ARABIC.search(text or ""))
        if arabic_hint is not None:
            ack = {"text": arabic_hint["ack"],
                   "by": "Zero (shared core expert)", "language": "ar",
                   "dialect_hint": arabic_hint["dialect_hint"],
                   "source": "arabic_router_gulf_ack"}
        else:
            ack = {"text": "تمام، أشتغل عليها الآن." if arabic
                   else "Got it — working on it now.",
                   "by": "Zero (shared core expert)",
                   "language": "ar" if arabic else "en"}
        stamp("instant_ack", s, dict(ack))
        ack_latency_ms = steps[0]["took_ms"]
        ack_callback_error = None
        if on_ack is not None:
            try:
                on_ack(dict(ack))
            except Exception as exc:  # noqa: BLE001 - ack must not break
                ack_callback_error = type(exc).__name__

        # Resident Blood lane: consulted only after the ack is stamped,
        # so instant-ack-first and its latency are untouched, but
        # before vision/routing so its raise-only safety gate can
        # tighten provider/escalation/sync decisions below. Global:
        # every non-empty text, any language/script. Modality is
        # metadata evidence only (default text; a frame alone does not
        # change it, preserving prior semantics). Its time is reported
        # in blood_core.took_ms and in total_ms, not hidden elsewhere.
        if modality not in ("text", "voice", "image", "video",
                            "screen", "file", "audio"):
            modality = "text"
        s = time.perf_counter()
        blood_hint, blood_info = self._blood_hint(text or "", modality)
        blood_info["took_ms"] = round(
            (time.perf_counter() - s) * 1000, 3)

        # Boundary sanitisation (cheap, after ack): invalid inputs fail
        # conservative, never unlimited and never crash the event.
        warnings = list(self.config_warnings)
        if ack_callback_error:
            warnings.append("ack_callback_error_ignored:"
                            + ack_callback_error)
        if arabic_info["error"] and arabic_info["error"] not in warnings:
            warnings.append(arabic_info["error"])
        if blood_info["error"] and blood_info["error"] not in warnings:
            warnings.append(blood_info["error"])
        battery_unknown = not _finite_number(battery_pct)
        if battery_unknown:
            warnings.append("battery_unknown_treated_as_critical")
            battery_for_differ = None  # differ: unknown = highest bar
        else:
            battery_for_differ = max(0.0, min(100.0, float(battery_pct))) / 100.0
        if thermal not in ("nominal", "fair", "serious", "critical"):
            warnings.append("thermal_unknown_treated_as_serious")
            thermal = "serious"

        # 2) Vision gate. Private-only change => no vision (differ's
        #    rule); any private rectangle present => provider send is
        #    forbidden outright, vision (if needed for a public change)
        #    is local-only after masking.
        s = time.perf_counter()
        private_rects = list(private_rects or [])
        if frame is None:
            vision = {"needed": False, "reason": "no_frame_text_only",
                      "provider_allowed": False, "must_mask_private": False,
                      "private_change_present": False,
                      "provider_blocked_by_blood_safety": bool(
                          blood_info["provider_blocked"]),
                      "sticky_private_tiles": 0, "changed_ratio": 0.0}
        else:
            d = self.differ.observe(
                frame, width, height, tree_text=tree_text,
                tree_reliable=tree_reliable, private_rects=private_rects,
                battery_level=battery_for_differ, charging=charging)
            # Sticky formerly-private tiles (rect removed/flickered)
            # still forbid a provider send and still require masking:
            # private_rects alone is not the whole private surface.
            mask_count = len(getattr(d, "mask_tiles", ()) or ())
            sticky = int(getattr(d, "sticky_private_count", 0) or 0)
            vision = {"needed": bool(d.needs_vision), "reason": d.reason,
                      # Blood safety (block / privacy>=2) can only
                      # tighten provider access, never grant it.
                      "provider_allowed": bool(d.needs_vision
                                               and not private_rects
                                               and mask_count == 0
                                               and not blood_info[
                                                   "provider_blocked"]),
                      "must_mask_private": bool(d.needs_vision
                                                and (private_rects or mask_count)),
                      "private_change_present": bool(d.private_change_present),
                      "provider_blocked_by_blood_safety": bool(
                          blood_info["provider_blocked"]),
                      "sticky_private_tiles": sticky,
                      "changed_ratio": round(d.changed_ratio, 4),
                      "changed_tiles": d.changed_count}
            if d.private_change_present and not d.needs_vision:
                vision["reason"] = "private_only_change_no_vision_no_provider"
        stamp("vision_gate", s, dict(vision))

        # 3) Experts: keyword evidence + persisted-graph route evidence,
        #    then the budget router has the final say (RAM/battery/
        #    thermal). Offline does not stop local experts.
        s = time.perf_counter()
        scores = classify_text(text)
        graph_route = self.store.route(text) if text else {
            "primary": "core", "confidence": 0.2, "escalate_big": True, "scores": {}}
        g = graph_route.get("scores") or {}
        if g:
            top = max(g.values())
            for name, val in g.items():
                if name in SPECIALISTS and top > 0:
                    scores[name] = round(max(scores.get(name, 0.0),
                                             0.8 * val / top), 3)
        # Arabic hint merge: add/raise only, never lower or remove
        # existing evidence. The moe router below still has the final
        # say, so the <=2 / RAM / battery / thermal budgets cannot be
        # bypassed by a hint.
        if arabic_hint is not None:
            for name, val in arabic_hint["merged_scores"].items():
                scores[name] = round(max(scores.get(name, 0.0), val), 3)
        # Blood hint merge: same add/raise-only rule, one derivative
        # score at most. The moe router below still has the final say,
        # so <=2 / RAM / battery / thermal cannot be bypassed.
        if blood_hint is not None:
            for name, val in blood_hint["merged_scores"].items():
                scores[name] = round(max(scores.get(name, 0.0), val), 3)
        task_type = max(scores, key=scores.get) if scores else "chat"
        if complexity is None:
            cx = _complexity(text, scores, vision["needed"])
        elif _finite_number(complexity):
            cx = round(max(0.0, min(1.0, float(complexity))), 3)
        else:  # NaN/inf/bool/text: simple, never escalates on garbage
            cx = 0.0
            warnings.append("complexity_invalid_treated_as_simple")
        routed = self.router.route(task_type, scores, complexity=cx,
                                   battery_pct=battery_pct,
                                   charging=charging, thermal=thermal)
        experts = {"shared": routed["shared"],
                   "specialists": routed["specialists"],
                   "task_type": task_type, "complexity": cx,
                   "scores": scores, "resident_mb": routed["resident_mb"],
                   "ram_budget_mb": routed["ram_budget_mb"],
                   "energy_units": routed["energy_units"],
                   "degraded": routed["degraded"],
                   "battery_unknown": bool(routed.get("battery_unknown")),
                   "input_warnings": warnings + list(
                       routed.get("input_warnings") or []),
                   "arabic_hint_applied": arabic_info["applied"],
                   "arabic_merged_scores": dict(
                       arabic_info["merged_scores"]),
                   "blood_hint_applied": blood_info["applied"],
                   "blood_merged_scores": dict(
                       blood_info["merged_scores"]),
                   "offline_local_only": not online}
        stamp("experts", s, {"shared": experts["shared"],
                             "specialists": experts["specialists"],
                             "degraded": experts["degraded"],
                             "blood_core_applied": blood_info["applied"],
                             "safety_action": blood_info["action"]})

        # 4) Escalation to big Zero: wanted for low local confidence or
        #    high complexity; blocked by private screen, deferred offline.
        s = time.perf_counter()
        want, reasons = False, []
        if text and graph_route.get("escalate_big") and not scores:
            want = True
            reasons.append("low_local_confidence_no_domain_evidence")
        if cx >= 0.85:
            want = True
            reasons.append("high_complexity")
        if routed["degraded"] and cx >= 0.7:
            want = True
            reasons.append("specialists_degraded:" + ",".join(routed["degraded"]))
        # Arabic hint may only RAISE escalation (weak/ambiguous Arabic
        # evidence must not be silently answered locally just because
        # the hint added a score); it never clears an existing want,
        # and the private/offline rules below still win over it.
        if arabic_hint is not None and arabic_hint["escalate_big"]:
            want = True
            reasons.append("arabic_router_escalation_hint:" + ",".join(
                arabic_hint["escalation_reasons"] or ["unspecified"]))
        # Blood may only RAISE escalation want; its safety gate below
        # can then hold that escalation, and private/offline rules
        # still win over everything. A benign Blood hint clears
        # nothing: every pre-existing want/block survives it.
        if blood_hint is not None and blood_hint["action"] == "escalate_big":
            want = True
            reasons.append("blood_core_escalation_hint")
        private_block = bool(private_rects
                             or vision["private_change_present"]
                             or vision.get("sticky_private_tiles"))
        if want and private_block:
            escalate, esc_reason, deferred = False, "private_screen_no_provider", False
        elif want and blood_info["escalation_blocked"]:
            escalate, deferred = False, False
            esc_reason = ("blood_safety_block_no_provider"
                          if blood_info["action"] == "block"
                          else "blood_privacy_no_provider")
        elif want and blood_info["needs_confirmation"]:
            # Confirm with the user before any outward action,
            # including sending the request to big Zero.
            escalate, esc_reason, deferred = \
                False, "blood_ask_confirm_before_escalation", True
        elif want and not online:
            escalate, esc_reason, deferred = False, "offline_deferred", True
        elif want:
            escalate, esc_reason, deferred = True, ";".join(reasons), False
        else:
            escalate, esc_reason, deferred = False, "small_zero_sufficient", False
        escalation = {"escalate_to_big_zero": escalate, "reason": esc_reason,
                      "wanted": want, "deferred": deferred,
                      "needs_confirmation": bool(
                          blood_info["needs_confirmation"]),
                      "blocked_by_blood_safety": bool(
                          blood_info["escalation_blocked"])}
        stamp("escalation", s, dict(escalation))

        # 5) Sync delta: consent fail-closed (zero-sync), and offline
        #    blocks before anything is prepared. Preparing never
        #    advances the watermark; only a peer ack would (not here).
        s = time.perf_counter()
        if blood_info["sync_blocked"]:
            # Secret-shaped request: prepare no delta at all, consent
            # or not. Blood can only tighten sync, never allow it.
            sync = {"allowed": False, "bytes": 0,
                    "reason": "blood_safety_block_no_sync"}
        elif not online:
            sync = {"allowed": False, "bytes": 0, "reason": "offline_blocked"}
        else:
            prepared = prepare_delta(self.store, consent)
            if prepared.payload:
                sync = {"allowed": True, "bytes": len(prepared.payload),
                        "reason": "consented_delta_prepared_not_sent",
                        "report": {k: v for k, v in prepared.report.items()
                                   if not k.startswith("_")}}
            else:
                sync = {"allowed": False, "bytes": 0,
                        "reason": "no_valid_consent_fail_closed"}
        stamp("sync", s, {"allowed": sync["allowed"], "bytes": sync["bytes"],
                          "reason": sync["reason"]})

        # A blocked (secret-shaped) text is never remembered either.
        if remember and text and not blood_info["sync_blocked"]:
            self.remember(text, tags=(task_type,) if task_type in SPECIALISTS else ())

        safety = {"action": blood_info["action"],
                  "danger": blood_info["danger"],
                  "privacy": blood_info["privacy"],
                  "needs_confirmation": bool(
                      blood_info["needs_confirmation"]),
                  "escalation_blocked": bool(
                      blood_info["escalation_blocked"]),
                  "provider_blocked": bool(blood_info["provider_blocked"]),
                  "sync_blocked": bool(blood_info["sync_blocked"]),
                  "reason": ("remove_secret_before_continuing"
                             if blood_info["action"] == "block" else
                             "confirm_before_acting"
                             if blood_info["needs_confirmation"] else
                             "private_content_no_provider"
                             if blood_info["provider_blocked"] else None)}
        return {"model": "Zero", "device": self.device, "steps": steps,
                "ack": ack, "ack_latency_ms": ack_latency_ms,
                "arabic": arabic_info, "blood_core": blood_info,
                "safety": safety,
                "vision": vision, "experts": experts,
                "escalation": escalation, "sync": sync,
                "total_ms": round((time.perf_counter() - t0) * 1000, 3)}
