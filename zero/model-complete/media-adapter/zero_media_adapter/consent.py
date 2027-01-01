"""Original consent gate for camera/microphone capture.

Capability is not permission: an adapter may *have* a camera while the
gate still refuses capture. Grants are scoped, expiring, revocable,
and audited without storing any media. Time is injectable so tests are
deterministic and synthetic.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field

SCOPES = ("camera", "mic", "camera+mic")


class ConsentError(PermissionError):
    """Raised when capture is attempted without a live matching grant."""


@dataclass
class _Grant:
    scope: str
    subject: str
    expires_at: float
    revoked: bool = False

    def covers(self, scope: str) -> bool:
        if self.scope == scope:
            return True
        return self.scope == "camera+mic" and scope in ("camera", "mic")


@dataclass
class ConsentGate:
    _grants: list[_Grant] = field(default_factory=list)
    audit: list[dict] = field(default_factory=list)

    def grant(self, scope: str, subject: str = "synthetic-user",
              ttl_seconds: float = 300.0, now: float | None = None) -> None:
        if scope not in SCOPES:
            raise ValueError(f"unknown consent scope: {scope!r}")
        if ttl_seconds <= 0:
            raise ValueError("ttl_seconds must be positive")
        t = time.monotonic() if now is None else now
        self._grants.append(_Grant(scope, subject, t + ttl_seconds))
        self.audit.append({"event": "grant", "scope": scope,
                           "subject": subject, "at": t})

    def revoke(self, scope: str | None = None,
               now: float | None = None) -> int:
        t = time.monotonic() if now is None else now
        count = 0
        for g in self._grants:
            if not g.revoked and (scope is None or g.covers(scope)
                                  or g.scope == scope):
                g.revoked = True
                count += 1
        self.audit.append({"event": "revoke", "scope": scope,
                           "count": count, "at": t})
        return count

    def allowed(self, scope: str, now: float | None = None) -> bool:
        if scope not in ("camera", "mic"):
            raise ValueError(f"capture scope must be camera or mic: {scope!r}")
        t = time.monotonic() if now is None else now
        return any(
            not g.revoked and g.expires_at > t and g.covers(scope)
            for g in self._grants
        )

    def require(self, scope: str, now: float | None = None) -> None:
        t = time.monotonic() if now is None else now
        if not self.allowed(scope, now=t):
            self.audit.append({"event": "refused", "scope": scope, "at": t})
            raise ConsentError(f"no live consent grant for {scope}")
        self.audit.append({"event": "allowed", "scope": scope, "at": t})
