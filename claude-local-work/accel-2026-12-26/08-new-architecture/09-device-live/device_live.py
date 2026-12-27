"""Original local slice for Mute "device live" session logic.

Synthetic data only. This module never captures a screen, connects to a
device, sends anything, or records real content. It models, as a pure
state machine, the rules specified in DEVICE-LIVE.md:

- explicit per-session consent, scoped per surface (white page / WhatsApp)
- a persistent live indicator while a session is active
- Take Control by the user freezes Mute immediately; only an explicit
  Give Back by the user resumes it
- privacy masking of regions and sensitive fields
- hard gates (login / verification / payment / publish) that freeze Mute
- no recording by default; recording only on explicit request, deletable
- adaptive quality from latency / bandwidth inputs
- immediate stop from any state, session expiry

No third-party code or text. Standard library only.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum


class Surface(Enum):
    WHITE_PAGE = "white_page"
    WHATSAPP = "whatsapp"


class State(Enum):
    IDLE = "idle"
    CONSENT_PENDING = "consent_pending"
    LIVE_MUTE = "live_mute_control"        # Mute may act, user watching
    LIVE_USER = "live_user_control"        # user took control; Mute frozen
    GATE_PAUSED = "gate_paused"            # login/verify/payment/publish
    PRIVACY_PAUSED = "privacy_paused"      # sensitive content on screen
    DISCONNECTED_FROZEN = "disconnected_frozen"  # control channel lost
    STOPPED = "stopped"                    # ended by stop / revoke / expiry


class GateKind(Enum):
    LOGIN = "login"
    VERIFICATION = "verification"   # OTP / captcha / 2FA
    PAYMENT = "payment"
    PUBLISH = "publish"             # post / send / deploy to others
    DELETE = "delete"               # irreversible deletion


class MaskCategory(Enum):
    PASSWORD = "password"
    NOTIFICATION = "notification"
    OTHER_CHAT = "other_chat"
    CUSTOM = "custom"


SENSITIVE_FIELD_TYPES = {"password", "otp", "card_number", "cvv", "pin"}


class RuleError(Exception):
    """Raised when an action violates a device-live rule."""


@dataclass(frozen=True)
class Region:
    x: int
    y: int
    w: int
    h: int
    category: MaskCategory = MaskCategory.CUSTOM
    label: str = ""

    def __post_init__(self) -> None:
        if self.w <= 0 or self.h <= 0:
            raise ValueError("region must have positive size")

    def contains(self, px: int, py: int) -> bool:
        return self.x <= px < self.x + self.w and self.y <= py < self.y + self.h

    def overlaps(self, other: "Region") -> bool:
        return not (
            self.x + self.w <= other.x
            or other.x + other.w <= self.x
            or self.y + self.h <= other.y
            or other.y + other.h <= self.y
        )


@dataclass(frozen=True)
class QualityProfile:
    mode: str            # "full" | "balanced" | "low" | "snapshots"
    fps: int
    scale: float         # resolution scale 0..1
    bitrate_kbps_cap: int


def choose_quality(latency_ms: float, bandwidth_kbps: float,
                   surface: Surface = Surface.WHITE_PAGE) -> QualityProfile:
    """Adaptive quality: degrade fps/scale before letting latency grow.

    WhatsApp is a fallback surface, so it is capped lower and falls back
    to periodic snapshots sooner. Pure function of synthetic inputs.
    """
    if latency_ms < 0 or bandwidth_kbps < 0:
        raise ValueError("latency/bandwidth must be non-negative")
    if surface is Surface.WHATSAPP:
        if latency_ms <= 400 and bandwidth_kbps >= 800:
            return QualityProfile("low", 5, 0.5, 600)
        return QualityProfile("snapshots", 1, 0.5, 200)
    if latency_ms <= 150 and bandwidth_kbps >= 4000:
        return QualityProfile("full", 30, 1.0, 6000)
    if latency_ms <= 350 and bandwidth_kbps >= 1500:
        return QualityProfile("balanced", 15, 0.75, 2500)
    if latency_ms <= 800 and bandwidth_kbps >= 500:
        return QualityProfile("low", 8, 0.5, 900)
    return QualityProfile("snapshots", 1, 0.5, 250)


@dataclass
class Consent:
    surfaces: frozenset
    granted_at_tick: int
    expires_at_tick: int
    recording_allowed: bool = False


@dataclass
class DeviceLiveSession:
    """One live-view session. `now` is a synthetic tick counter."""

    state: State = State.IDLE
    now: int = 0
    consent: Consent | None = None
    surface: Surface | None = None
    masks: list = field(default_factory=list)
    pending_actions: list = field(default_factory=list)
    cursor: tuple | None = None          # virtual cursor (x, y), visible
    typing_field_type: str | None = None  # virtual keyboard target type
    active_gate: GateKind | None = None
    recording: bool = False
    recordings: list = field(default_factory=list)  # synthetic ids only
    audit: list = field(default_factory=list)
    connected: bool = True
    last_heartbeat_tick: int = 0
    _rec_seq: int = 0
    _pre_disconnect_state: State | None = None

    # -- helpers ---------------------------------------------------------
    def _log(self, event: str) -> None:
        # Audit never carries typed text or field contents.
        self.audit.append({"tick": self.now, "event": event,
                           "state": self.state.value})

    @property
    def indicator_visible(self) -> bool:
        """Persistent indicator: on in every non-idle, non-stopped state
        once consent was granted, and also while consent is pending so
        the request itself is never invisible."""
        return self.state not in (State.IDLE, State.STOPPED)

    @property
    def mute_may_act(self) -> bool:
        return self.state is State.LIVE_MUTE and self.active_gate is None

    def _require(self, *states: State) -> None:
        if self.state not in states:
            raise RuleError(
                f"action not allowed in state {self.state.value}")

    # -- consent lifecycle ----------------------------------------------
    def request_session(self, surface: Surface) -> None:
        self._require(State.IDLE, State.STOPPED)
        self.surface = surface
        self.state = State.CONSENT_PENDING
        self._log(f"consent_requested:{surface.value}")

    def grant_consent(self, surfaces, ttl_ticks: int,
                      recording_allowed: bool = False) -> None:
        self._require(State.CONSENT_PENDING)
        surfaces = frozenset(surfaces)
        if self.surface not in surfaces:
            raise RuleError("consent does not cover requested surface")
        if ttl_ticks <= 0:
            raise RuleError("consent ttl must be positive")
        self.consent = Consent(surfaces, self.now, self.now + ttl_ticks,
                               recording_allowed)
        self.state = State.LIVE_MUTE
        self._log("consent_granted")

    def deny_consent(self) -> None:
        self._require(State.CONSENT_PENDING)
        self.state = State.STOPPED
        self._log("consent_denied")

    def switch_surface(self, surface: Surface) -> None:
        """Moving the live view to another surface (e.g. WhatsApp) needs
        that surface inside the granted consent scope; otherwise a fresh
        explicit consent is required."""
        self._require(State.LIVE_MUTE, State.LIVE_USER,
                      State.GATE_PAUSED, State.PRIVACY_PAUSED)
        if self.consent is None or surface not in self.consent.surfaces:
            raise RuleError(
                f"surface {surface.value} not in consent scope; "
                "new explicit consent required")
        self.surface = surface
        self._log(f"surface_switched:{surface.value}")

    def tick(self, steps: int = 1) -> None:
        if steps < 0:
            raise ValueError("steps must be non-negative")
        self.now += steps
        if (self.consent is not None
                and self.state not in (State.IDLE, State.STOPPED)
                and self.now >= self.consent.expires_at_tick):
            self._freeze_and_stop("consent_expired")

    # -- control ---------------------------------------------------------
    def queue_mute_action(self, action: str) -> None:
        if not self.mute_may_act:
            raise RuleError("Mute is frozen; action refused")
        self.pending_actions.append(action)
        self._log("mute_action_queued")

    def take_control(self, actor: str) -> None:
        """User-only. Freezes Mute immediately and drops queued actions
        so nothing executes after the handover."""
        if actor != "user":
            raise RuleError("only the user can take control")
        self._require(State.LIVE_MUTE, State.GATE_PAUSED,
                      State.PRIVACY_PAUSED, State.DISCONNECTED_FROZEN)
        dropped = len(self.pending_actions)
        self.pending_actions.clear()
        self.active_gate = None
        self.state = State.LIVE_USER
        self._log(f"user_took_control:dropped={dropped}")

    def give_back(self, actor: str) -> None:
        """Explicit user-only hand-back. Mute can never resume itself,
        and there is no timeout-based auto-resume."""
        if actor != "user":
            raise RuleError("only the user can give control back")
        self._require(State.LIVE_USER)
        self.state = State.LIVE_MUTE
        self._log("user_gave_back_control")

    def stop(self, actor: str) -> None:
        """Immediate stop from any active state. User can always stop;
        Mute can stop its own session too (fail-safe direction)."""
        if actor not in ("user", "mute"):
            raise RuleError("unknown actor")
        self._require(State.CONSENT_PENDING, State.LIVE_MUTE,
                      State.LIVE_USER, State.GATE_PAUSED,
                      State.PRIVACY_PAUSED, State.DISCONNECTED_FROZEN)
        self._freeze_and_stop(f"stopped_by:{actor}")

    def _freeze_and_stop(self, reason: str) -> None:
        self.pending_actions.clear()
        self.active_gate = None
        self.recording = False
        self.cursor = None
        self.typing_field_type = None
        self.state = State.STOPPED
        self._log(reason)

    # -- privacy masking ---------------------------------------------------
    def add_mask(self, region: Region) -> None:
        self.masks.append(region)
        self._log(f"mask_added:{region.category.value}")

    def remove_mask(self, region: Region) -> None:
        self.masks.remove(region)
        self._log(f"mask_removed:{region.category.value}")

    def is_masked(self, px: int, py: int) -> bool:
        return any(m.contains(px, py) for m in self.masks)

    def visible_regions(self, regions) -> list:
        """Filter a synthetic frame description: any region overlapping a
        mask is withheld from the live view entirely."""
        return [r for r in regions
                if not any(r.overlaps(m) for m in self.masks)]

    def describe_field(self, field_type: str, region: Region) -> dict:
        """A sensitive field is auto-masked even without a manual mask,
        and its content is never described."""
        sensitive = field_type in SENSITIVE_FIELD_TYPES
        if sensitive and not any(region.overlaps(m) for m in self.masks):
            self.add_mask(Region(region.x, region.y, region.w, region.h,
                                 MaskCategory.PASSWORD, "auto"))
        return {"field_type": field_type, "masked": sensitive,
                "content": None if sensitive else "<synthetic>"}

    def set_cursor(self, x: int, y: int) -> dict:
        """Virtual cursor is always visible to the user, but its exact
        position inside a masked region is not reported."""
        self._require(State.LIVE_MUTE, State.LIVE_USER)
        self.cursor = (x, y)
        return {"visible": True, "masked": self.is_masked(x, y),
                "x": None if self.is_masked(x, y) else x,
                "y": None if self.is_masked(x, y) else y}

    def type_text(self, text: str, field_type: str = "text") -> dict:
        """Virtual keyboard: typing is shown as activity, but sensitive
        text is never echoed into the view, audit, or recordings."""
        if not self.mute_may_act:
            raise RuleError("Mute is frozen; typing refused")
        self.typing_field_type = field_type
        sensitive = field_type in SENSITIVE_FIELD_TYPES
        self._log("typing_sensitive_redacted" if sensitive
                  else "typing_text")
        return {"field_type": field_type,
                "display": "••••" if sensitive else text,
                "length": len(text)}

    # -- gates -------------------------------------------------------------
    def hit_gate(self, kind: GateKind) -> None:
        """Login / verification / payment / publish / delete: freeze and
        hand the moment to the user. Mute never crosses a gate itself."""
        self._require(State.LIVE_MUTE)
        self.pending_actions.clear()
        self.active_gate = kind
        self.state = State.GATE_PAUSED
        self._log(f"gate:{kind.value}")

    def resolve_gate(self, actor: str, approved: bool) -> None:
        """Only the user resolves a gate, explicitly, per occurrence.
        Approval returns to live view but does not pre-approve the next
        gate; refusal keeps Mute frozen under user control."""
        if actor != "user":
            raise RuleError("only the user can resolve a gate")
        self._require(State.GATE_PAUSED)
        kind = self.active_gate
        self.active_gate = None
        self.state = State.LIVE_MUTE if approved else State.LIVE_USER
        self._log(f"gate_resolved:{kind.value}:"
                  f"{'approved' if approved else 'refused'}")

    def privacy_pause(self) -> None:
        self._require(State.LIVE_MUTE)
        self.pending_actions.clear()
        self.state = State.PRIVACY_PAUSED
        self._log("privacy_paused")

    def privacy_resume(self, actor: str) -> None:
        if actor != "user":
            raise RuleError("only the user can resume after privacy pause")
        self._require(State.PRIVACY_PAUSED)
        self.state = State.LIVE_MUTE
        self._log("privacy_resumed_by_user")

    # -- disconnect / reconnect ---------------------------------------------
    def heartbeat(self) -> None:
        self.last_heartbeat_tick = self.now
        self.connected = True

    def check_heartbeat(self, timeout_ticks: int) -> bool:
        """Stale heartbeat = lost control channel (e.g. WhatsApp link or
        laptop network). Supervised live action freezes; it never keeps
        running unwatched. Returns True if this call froze the session."""
        if self.state in (State.IDLE, State.STOPPED):
            return False
        if self.now - self.last_heartbeat_tick > timeout_ticks:
            return self.on_disconnect()
        return False

    def on_disconnect(self) -> bool:
        if not self.connected and self.state is State.DISCONNECTED_FROZEN:
            return False
        self.connected = False
        if self.state is State.LIVE_MUTE:
            self._pre_disconnect_state = self.state
            self.pending_actions.clear()
            self.state = State.DISCONNECTED_FROZEN
            self._log("disconnected_frozen")
            return True
        # Already frozen states (user control / gate / privacy) stay as
        # they are; only the link flag changes.
        self._log("disconnected_already_frozen")
        return False

    def on_reconnect(self, actor: str) -> dict:
        """Reconnect never auto-resumes. It returns a state snapshot so
        the user sees where things stand, then an explicit resume (or
        Take Control / Stop) decides what happens next."""
        if actor != "user":
            raise RuleError("only the user reconnects the control channel")
        self.connected = True
        self.last_heartbeat_tick = self.now
        self._log("reconnected_snapshot_sent")
        return {
            "state": self.state.value,
            "indicator_visible": self.indicator_visible,
            "surface": self.surface.value if self.surface else None,
            "active_gate": self.active_gate.value
                           if self.active_gate else None,
            "mask_count": len(self.masks),
            "pending_actions": len(self.pending_actions),
            "recording": self.recording,
            "recordings": list(self.recordings),
        }

    def resume_after_reconnect(self, actor: str) -> None:
        if actor != "user":
            raise RuleError("only the user can resume after reconnect")
        self._require(State.DISCONNECTED_FROZEN)
        if not self.connected:
            raise RuleError("still disconnected")
        self.state = State.LIVE_MUTE
        self._pre_disconnect_state = None
        self._log("resumed_after_reconnect_by_user")

    # -- recording -----------------------------------------------------------
    def start_recording(self, actor: str) -> str:
        """Off by default. Only the user's explicit request, and only if
        the session consent allowed recording at all."""
        if actor != "user":
            raise RuleError("only the user can start recording")
        self._require(State.LIVE_MUTE, State.LIVE_USER)
        if self.consent is None or not self.consent.recording_allowed:
            raise RuleError("recording not allowed by session consent")
        if self.recording:
            raise RuleError("already recording")
        self._rec_seq += 1
        rec_id = f"synthetic-rec-{self._rec_seq}"
        self.recordings.append(rec_id)
        self.recording = True
        self._log("recording_started_by_user")
        return rec_id

    def stop_recording(self, actor: str) -> None:
        if actor != "user":
            raise RuleError("only the user can stop recording")
        if not self.recording:
            raise RuleError("not recording")
        self.recording = False
        self._log("recording_stopped_by_user")

    def delete_recording(self, actor: str, rec_id: str) -> None:
        if actor != "user":
            raise RuleError("only the user can delete a recording")
        if rec_id not in self.recordings:
            raise RuleError("unknown recording")
        self.recordings.remove(rec_id)
        if not self.recordings:
            self.recording = False
        self._log("recording_deleted_by_user")
