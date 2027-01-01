"""Original media skill contract. No downloading; plans only."""
from dataclasses import dataclass

@dataclass
class Plan:
    route: str
    needs_confirmation: bool
    reason: str

def plan(intent, licensed=False, own_content=False, size_mb=0):
    # Blood decision: cheapest sufficient route first
    if intent in ("summarize","translate","questions"):
        return Plan("metadata_then_subtitles", False, "kilobytes, no download")
    if intent == "transcribe":
        if licensed or own_content:
            return Plan("licensed_audio_only", size_mb > 50, "audio for ASR")
        return Plan("subtitles_only", False, "unlicensed audio refused")
    if intent == "download":
        if licensed or own_content:
            return Plan("licensed_video", True, "Ansy confirms large download")
        return Plan("refuse", False, "protected content never downloaded")
    return Plan("metadata", False, "unknown intent, metadata first")

def guard(route, licensed=False, own_content=False, confirmed=False, drm=False, private=False, cookies=False):
    # Rust guard rules mirrored for tests; guard.rs is production owner
    if drm or private: return "deny"
    if cookies and not confirmed: return "deny"
    if route in ("licensed_audio_only","licensed_video"):
        if not (licensed or own_content): return "deny"
        if route == "licensed_video" and not confirmed: return "confirm"
    return "allow"
