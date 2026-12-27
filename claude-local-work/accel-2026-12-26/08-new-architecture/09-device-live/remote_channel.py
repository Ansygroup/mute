"""Original local slice: WhatsApp 1:1 as remote-control channel for a
Mute core running on the user's own laptop (Linux first).

Synthetic data only. Nothing here connects to WhatsApp, a device, or a
network. It models the channel rules from DEVICE-LIVE.md:

- commands accepted only from the single owner identity, only in a 1:1
  chat (never a group), only from an allow-list of command kinds
- every envelope carries an idempotency key + sequence number; a
  redelivery after reconnect returns the stored result and never
  re-executes (no duplicate actions, no duplicate files)
- out-of-order deliveries are buffered until the gap fills, so commands
  execute in the order the user sent them
- an offline outbox on the laptop queues results/files while the link
  is down and flushes in order on reconnect; unacked items are resent
  and deduplicated by the receiver
- result/file packages carry name, size in bytes and sha256, split into
  hashed chunks so a partial transfer is detectable and resumable
- expired envelopes are refused, not executed late

Standard library only; no third-party code or text.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field

from device_live import DeviceLiveSession, RuleError, Surface

ALLOWED_COMMANDS = {
    "status", "request_live", "grant_consent", "deny_consent",
    "take_control", "give_back", "stop", "resolve_gate",
    "resume_after_reconnect", "start_recording", "stop_recording",
    "delete_recording",
}


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


@dataclass(frozen=True)
class Envelope:
    msg_id: str            # idempotency key, unique per sender
    seq: int               # per-sender order, starting at 1
    sender: str            # synthetic owner id, e.g. "ansy"
    chat_kind: str         # "1to1" | "group"
    kind: str              # command kind, or "result" / "file"
    payload: dict
    created_tick: int
    expires_tick: int


@dataclass
class CommandReceiver:
    """Laptop side: validates and executes owner commands exactly once."""

    owner_id: str
    session: DeviceLiveSession
    now: int = 0
    _seen: dict = field(default_factory=dict)      # msg_id -> result
    _buffer: dict = field(default_factory=dict)    # seq -> Envelope
    _next_seq: int = 1
    executed: list = field(default_factory=list)   # kinds, in order

    def receive(self, env: Envelope) -> dict:
        if env.sender != self.owner_id:
            return {"status": "rejected", "reason": "not_owner",
                    "msg_id": env.msg_id}
        if env.chat_kind != "1to1":
            return {"status": "rejected", "reason": "not_1to1",
                    "msg_id": env.msg_id}
        if env.msg_id in self._seen:
            # Redelivery (e.g. ack lost before reconnect): same answer,
            # no second execution.
            return {**self._seen[env.msg_id], "duplicate": True}
        if self.now > env.expires_tick:
            result = {"status": "rejected", "reason": "expired",
                      "msg_id": env.msg_id}
            self._seen[env.msg_id] = result
            return result
        if env.seq > self._next_seq:
            self._buffer[env.seq] = env
            return {"status": "buffered", "msg_id": env.msg_id,
                    "waiting_for_seq": self._next_seq}
        if env.seq < self._next_seq:
            return {"status": "rejected", "reason": "stale_seq",
                    "msg_id": env.msg_id}
        result = self._execute(env)
        # Drain any buffered successors now that the gap filled.
        while self._next_seq in self._buffer:
            nxt = self._buffer.pop(self._next_seq)
            self._execute(nxt)
        return result

    def _execute(self, env: Envelope) -> dict:
        self._next_seq = env.seq + 1
        if env.kind not in ALLOWED_COMMANDS:
            result = {"status": "rejected", "reason": "unknown_command",
                      "msg_id": env.msg_id}
            self._seen[env.msg_id] = result
            return result
        try:
            detail = self._dispatch(env.kind, env.payload)
            result = {"status": "ok", "msg_id": env.msg_id,
                      "kind": env.kind, "detail": detail}
        except (RuleError, KeyError, ValueError) as exc:
            result = {"status": "error", "msg_id": env.msg_id,
                      "kind": env.kind, "reason": str(exc)}
        self._seen[env.msg_id] = result
        self.executed.append(env.kind)
        return result

    def _dispatch(self, kind: str, p: dict) -> dict:
        s = self.session
        if kind == "status":
            return {"state": s.state.value,
                    "indicator_visible": s.indicator_visible,
                    "connected": s.connected}
        if kind == "request_live":
            s.request_session(Surface(p.get("surface", "whatsapp")))
        elif kind == "grant_consent":
            surfaces = [Surface(x) for x in p["surfaces"]]
            s.grant_consent(surfaces, int(p["ttl_ticks"]),
                            bool(p.get("recording_allowed", False)))
        elif kind == "deny_consent":
            s.deny_consent()
        elif kind == "take_control":
            s.take_control("user")
        elif kind == "give_back":
            s.give_back("user")
        elif kind == "stop":
            s.stop("user")
        elif kind == "resolve_gate":
            s.resolve_gate("user", bool(p["approved"]))
        elif kind == "resume_after_reconnect":
            s.resume_after_reconnect("user")
        elif kind == "start_recording":
            return {"recording_id": s.start_recording("user")}
        elif kind == "stop_recording":
            s.stop_recording("user")
        elif kind == "delete_recording":
            s.delete_recording("user", p["recording_id"])
        return {"state": s.state.value,
                "indicator_visible": s.indicator_visible}


@dataclass
class Outbox:
    """Laptop side queue for results/files while the link is down.

    Items leave only on ack. After a reconnect the unacked remainder is
    resent in original order; the phone side deduplicates by msg_id, so
    a lost ack never produces a duplicate result or file.
    """

    items: list = field(default_factory=list)   # Envelope, FIFO
    _seq: int = 0

    def enqueue(self, kind: str, payload: dict, now: int,
                ttl_ticks: int = 10_000) -> Envelope:
        self._seq += 1
        env = Envelope(msg_id=f"laptop-{self._seq}", seq=self._seq,
                       sender="mute-laptop", chat_kind="1to1", kind=kind,
                       payload=payload, created_tick=now,
                       expires_tick=now + ttl_ticks)
        self.items.append(env)
        return env

    def flush(self, deliver) -> dict:
        """deliver(env) -> bool ack. Stops at first failure, keeping the
        rest queued in order for the next reconnect."""
        sent = 0
        while self.items:
            env = self.items[0]
            if not deliver(env):
                break
            self.items.pop(0)
            sent += 1
        return {"sent": sent, "remaining": len(self.items)}


@dataclass
class ResultInbox:
    """Phone side: each result/file is accepted once, by msg_id."""

    accepted: list = field(default_factory=list)
    _seen_ids: set = field(default_factory=set)

    def deliver(self, env: Envelope) -> bool:
        if env.msg_id in self._seen_ids:
            return True  # ack again, but do not accept twice
        self._seen_ids.add(env.msg_id)
        self.accepted.append(env)
        return True


def make_file_package(name: str, data: bytes, chunk_size: int) -> dict:
    """Manifest + hashed chunks for sending a result file as an
    attachment. Synthetic bytes only in this slice."""
    if chunk_size <= 0:
        raise ValueError("chunk_size must be positive")
    chunks = [data[i:i + chunk_size]
              for i in range(0, len(data), chunk_size)] or [b""]
    manifest = {
        "name": name,
        "size_bytes": len(data),
        "sha256": sha256_hex(data),
        "chunk_size": chunk_size,
        "chunk_count": len(chunks),
        "chunk_sha256": [sha256_hex(c) for c in chunks],
    }
    return {"manifest": manifest, "chunks": chunks}


def reassemble(manifest: dict, received: dict) -> bytes:
    """received: {chunk_index: bytes}. Verifies every chunk hash, the
    total size and the whole-file sha256 before returning anything."""
    missing = [i for i in range(manifest["chunk_count"])
               if i not in received]
    if missing:
        raise ValueError(f"missing chunks: {missing}")
    parts = []
    for i in range(manifest["chunk_count"]):
        chunk = received[i]
        if sha256_hex(chunk) != manifest["chunk_sha256"][i]:
            raise ValueError(f"chunk {i} hash mismatch")
        parts.append(chunk)
    data = b"".join(parts)
    if len(data) != manifest["size_bytes"]:
        raise ValueError("size mismatch")
    if sha256_hex(data) != manifest["sha256"]:
        raise ValueError("file sha256 mismatch")
    return data


def describe_result(manifest: dict) -> str:
    """The line that accompanies an attachment: name, size, fingerprint,
    so the user can verify what arrived matches what was sent."""
    return (f"{manifest['name']} — {manifest['size_bytes']} bytes — "
            f"sha256:{manifest['sha256']}")
