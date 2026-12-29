#!/usr/bin/env python3
"""Zero decision pipeline: one product step wiring three prototypes.

Original adapter code only. It imports (never copies) the sibling modules:
  ../zero-screen-diff/screen_patch_diff.py  -> vision-needed gate
  ../zero-moe-router/zero_moe_router.py     -> shared + <=2 specialists
  ../zero-sync/zero_sync.py                 -> persisted graph + delta sync

Per input event it returns an ordered decision trace:
  1. instant acknowledgement (shared "core" expert, emitted first)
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
for _sibling in ("zero-screen-diff", "zero-moe-router", "zero-sync"):
    _p = os.path.join(os.path.dirname(_HERE), _sibling)
    if _p not in sys.path:
        sys.path.insert(0, _p)

from screen_patch_diff import ScreenPatchDiffer          # noqa: E402
from zero_moe_router import MoeRouter, SPECIALISTS, SHARED, LOAD_ALL_MB  # noqa: E402
from zero_sync import GraphStore, Consent, prepare_delta  # noqa: E402

__all__ = ["ZeroPipeline", "classify_text", "LOAD_ALL_MB", "SPECIALISTS", "SHARED"]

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


class ZeroPipeline:
    """One Zero process on one device: differ + router + graph store."""

    def __init__(self, device="iphone11_4gb", store_path=":memory:",
                 ram_budget_mb=None):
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

    def close(self):
        self.store.close()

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
               consent=None, complexity=None, remember=False):
        """Run one event through all five steps, in order. Returns trace."""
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
        s = time.perf_counter()
        arabic = bool(_ARABIC.search(text or ""))
        ack = {"text": "تمام، أشتغل عليها الآن." if arabic
               else "Got it — working on it now.",
               "by": "Zero (shared core expert)", "language": "ar" if arabic else "en"}
        stamp("instant_ack", s, dict(ack))
        ack_latency_ms = steps[0]["took_ms"]

        # Boundary sanitisation (cheap, after ack): invalid inputs fail
        # conservative, never unlimited and never crash the event.
        warnings = list(self.config_warnings)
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
                      "provider_allowed": bool(d.needs_vision
                                               and not private_rects
                                               and mask_count == 0),
                      "must_mask_private": bool(d.needs_vision
                                                and (private_rects or mask_count)),
                      "private_change_present": bool(d.private_change_present),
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
                   "offline_local_only": not online}
        stamp("experts", s, {"shared": experts["shared"],
                             "specialists": experts["specialists"],
                             "degraded": experts["degraded"]})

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
        private_block = bool(private_rects
                             or vision["private_change_present"]
                             or vision.get("sticky_private_tiles"))
        if want and private_block:
            escalate, esc_reason, deferred = False, "private_screen_no_provider", False
        elif want and not online:
            escalate, esc_reason, deferred = False, "offline_deferred", True
        elif want:
            escalate, esc_reason, deferred = True, ";".join(reasons), False
        else:
            escalate, esc_reason, deferred = False, "small_zero_sufficient", False
        escalation = {"escalate_to_big_zero": escalate, "reason": esc_reason,
                      "wanted": want, "deferred": deferred}
        stamp("escalation", s, dict(escalation))

        # 5) Sync delta: consent fail-closed (zero-sync), and offline
        #    blocks before anything is prepared. Preparing never
        #    advances the watermark; only a peer ack would (not here).
        s = time.perf_counter()
        if not online:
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

        if remember and text:
            self.remember(text, tags=(task_type,) if task_type in SPECIALISTS else ())

        return {"model": "Zero", "device": self.device, "steps": steps,
                "ack": ack, "ack_latency_ms": ack_latency_ms,
                "vision": vision, "experts": experts,
                "escalation": escalation, "sync": sync,
                "total_ms": round((time.perf_counter() - t0) * 1000, 3)}
