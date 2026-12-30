#!/usr/bin/env python3
"""Adapter: Blood Zero core lane -> zero-pipeline hint shape.

Drop-in hint source like the Arabic router: additive evidence only, the
pipeline's moe router and safety gate keep the final say. Fail-safe: any
error returns not-applied with existing-pipeline behaviour. Global:
language-agnostic, Arabic is one strength, not the identity.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from zero_blood_shell import decide  # noqa: E402


def blood_hint(text, device="unknown", binary=None):
    """Return pipeline-ready hint dict. Never raises."""
    info = {"applied": False, "source": "blood_core", "scores": {},
            "derivative": None, "danger": 0, "privacy": 0,
            "action": "answer", "confidence": 0.0, "engine": None}
    if not isinstance(text, str) or not text.strip():
        info["reason"] = "empty_text"
        return info
    try:
        d = decide({"v": 1, "id": "pipeline", "text": text[:4000],
                    "device": device if device in ("phone", "laptop") else "unknown"},
                   binary)
    except Exception as exc:  # shell already falls back; belt and braces
        info["reason"] = f"blood_error_failsafe:{type(exc).__name__}"
        return info
    conf = d["confidence"] / 100.0
    info.update({
        "applied": True,
        "derivative": d["derivative"],
        "intent": d["intent"],
        "danger": d["danger"],
        "privacy": d["privacy"],
        "action": d["action"],
        "confidence": conf,
        "engine": d["engine"],
        # Pipeline score scale 0..1; core gets no specialist score.
        "scores": {} if d["derivative"] == "core" else {d["derivative"]: conf},
        "normalized": d["normalized"],
    })
    return info


if __name__ == "__main__":
    import json
    print(json.dumps(blood_hint(" ".join(sys.argv[1:]) or "fix the code"),
                     ensure_ascii=False, indent=2))
