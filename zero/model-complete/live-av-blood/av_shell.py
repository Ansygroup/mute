#!/usr/bin/env python3
"""Zero live-AV shell prototype: safety/supervisor above the Blood lane.

Original, stdlib only, synthetic. The shell (later: Rust/platform code in
Mute / Mute Phone) owns everything Blood must never touch:
  - mic/camera capture and CONSENT (off by default; audio/frame events are
    refused until consent is explicitly granted per modality),
  - raw audio/video payloads, ASR/TTS, transport sockets and ALL crypto,
  - secrets/accounts/payment/publishing (never enter this lane at all),
  - interrupt semantics (stop playback, keep final transcript),
  - validation of every Blood reply, per-event timeout, restart budget,
  - an identical fixed-point Python fallback, so a dead/absent Blood
    binary degrades to the current Python behaviour, never to silence.

Blood (blood/main.blood, resident JSON-Lines, Stdio only) sees metadata
only: energy_milli, an 8x8 camera signature, packet seq numbers. It
decides speaking / look / play-wait-skip_lost-late. It cannot open the
mic or camera: `speaking`/`look` are advice the shell may veto (consent,
privacy screen, battery), and a Blood "look=1" with camera consent off
produces no capture.
"""
import json
import os
import subprocess
import threading

KINDS = {"audio", "frame", "packet", "interrupt", "reset", "ping", "shutdown"}
ACTIONS = {"none", "play", "wait", "skip_lost", "late"}
DEFAULT_TIMEOUT_S = 0.050          # 20ms audio frame budget + headroom
RESTART_BUDGET = 5
RESTART_WINDOW_S = 60.0
HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_BINARY = os.path.join(HERE, "blood", "zero_blood_live_av")


class FallbackAV:
    """Identical fixed-point semantics to blood/main.blood (shadow/fallback)."""

    def __init__(self):
        self.reset()

    def reset(self):
        self.ema_milli = 0
        self.hangover_left = 0
        self.speaking = 0
        self.prev_sig = None
        self.next_seq = 0
        self.buffered = set()
        self.lost_total = 0
        self.played_total = 0

    def event(self, req):
        kind = req["kind"]
        out = {"v": 1, "id": req.get("id", ""), "kind": kind, "speaking": self.speaking,
               "look": 0, "diff_milli": 0, "action": "none", "play_from": -1,
               "play_to": -1, "lost_total": self.lost_total,
               "played_total": self.played_total, "engine": "python-fallback"}
        if kind == "reset":
            self.reset()
            out.update(speaking=0, lost_total=0, played_total=0)
        elif kind == "audio":
            self.ema_milli = (int(req["energy_milli"]) + self.ema_milli) // 2
            if self.ema_milli >= 20:
                self.speaking, self.hangover_left = 1, 2
            elif self.hangover_left > 0:
                self.hangover_left -= 1
            else:
                self.speaking = 0
            out["speaking"] = self.speaking
        elif kind == "frame":
            sig = [int(x) for x in req["sig"]]
            if len(sig) == 64:
                if self.prev_sig is None:
                    out.update(look=1, diff_milli=1000)
                    self.prev_sig = sig
                else:
                    total = sum(abs(a - b) for a, b in zip(sig, self.prev_sig))
                    out["diff_milli"] = total * 1000 // (255 * 64)
                    if out["diff_milli"] >= 20:
                        out["look"] = 1
                        self.prev_sig = sig
        elif kind == "packet":
            seq = int(req["seq"])
            if seq < self.next_seq:
                out["action"] = "late"
            else:
                self.buffered.add(seq)
                if self.next_seq in self.buffered:
                    out["play_from"] = self.next_seq
                    while self.next_seq in self.buffered:
                        self.buffered.discard(self.next_seq)
                        self.next_seq += 1
                        self.played_total += 1
                    out.update(action="play", play_to=self.next_seq - 1)
                elif len(self.buffered) > 5:
                    smallest = min(self.buffered)
                    self.lost_total += smallest - self.next_seq
                    self.next_seq = smallest
                    out["play_from"] = self.next_seq
                    while self.next_seq in self.buffered:
                        self.buffered.discard(self.next_seq)
                        self.next_seq += 1
                        self.played_total += 1
                    out.update(action="skip_lost", play_to=self.next_seq - 1)
                else:
                    out["action"] = "wait"
            out.update(lost_total=self.lost_total, played_total=self.played_total)
        return out


class LiveAVShell:
    """Consent gate + Blood supervisor + fallback. One event in, one reply out."""

    def __init__(self, binary=DEFAULT_BINARY, timeout_s=DEFAULT_TIMEOUT_S):
        self.binary = binary
        self.timeout_s = timeout_s
        self.consent = {"audio": False, "frame": False}   # OFF by default
        self.fallback = FallbackAV()
        self.proc = None
        self.restarts = []
        self.lock = threading.Lock()
        self.n = 0

    def set_consent(self, modality, granted):
        assert modality in self.consent
        self.consent[modality] = bool(granted)
        if not granted:
            self.event({"kind": "reset"})   # drop VAD/sig state on revoke

    def _start(self):
        self.proc = subprocess.Popen(
            [self.binary], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            env={})                         # empty env, pipes only
        self._buf = b"" 

    def _blood_event(self, req):
        if self.proc is None or self.proc.poll() is not None:
            now = __import__("time").monotonic()
            self.restarts = [t for t in self.restarts if now - t < RESTART_WINDOW_S]
            if len(self.restarts) >= RESTART_BUDGET:
                raise RuntimeError("restart budget exhausted")
            self.restarts.append(now)
            self._start()
            # Resync state after (re)start: replay is the caller's job for
            # jitter; VAD/sig relearn in 1 frame. Reset keeps both sides equal.
            self._roundtrip({"v": 1, "id": "resync", "kind": "reset"})
            self.fallback.reset()
        return self._roundtrip(req)

    def _roundtrip(self, req):
        # Raw fd reads only: select()+buffered readline() deadlocks when a
        # reply already sits in Python's buffer (caught in first bench run).
        import os
        import select
        import time
        self.proc.stdin.write((json.dumps(req) + "\n").encode())
        self.proc.stdin.flush()
        deadline = time.monotonic() + self.timeout_s
        while b"\n" not in self._buf:
            left = deadline - time.monotonic()
            if left <= 0:
                raise TimeoutError("blood live-av timeout")
            ready, _, _ = select.select([self.proc.stdout], [], [], left)
            if not ready:
                raise TimeoutError("blood live-av timeout")
            chunk = os.read(self.proc.stdout.fileno(), 65536)
            if not chunk:
                raise EOFError("blood live-av EOF")
            self._buf += chunk
        line, self._buf = self._buf.split(b"\n", 1)
        return json.loads(line)

    @staticmethod
    def _validate(req, resp):
        if resp.get("v") != 1 or resp.get("id") != req.get("id", ""):
            raise ValueError("bad id/v")
        if resp.get("kind") != req["kind"] or resp.get("action") not in ACTIONS:
            raise ValueError("bad kind/action")
        if resp.get("speaking") not in (0, 1) or resp.get("look") not in (0, 1):
            raise ValueError("bad flags")
        if not (0 <= resp.get("diff_milli", -1) <= 1000):
            raise ValueError("bad diff")
        if resp.get("lost_total", -1) < 0 or resp.get("played_total", -1) < 0:
            raise ValueError("bad totals")

    def event(self, req):
        """req: {kind, energy_milli?|sig?|seq?}. Consent checked first."""
        kind = req.get("kind")
        if kind not in KINDS:
            raise ValueError(f"unknown kind {kind!r}")
        if kind in self.consent and not self.consent[kind]:
            return {"v": 1, "kind": kind, "speaking": 0, "look": 0,
                    "action": "none", "blocked": "no_consent",
                    "engine": "shell-gate"}
        with self.lock:
            self.n += 1
            wire = {"v": 1, "id": str(self.n), "kind": kind,
                    "energy_milli": int(req.get("energy_milli", 0)),
                    "sig": [int(x) for x in req.get("sig", [])],
                    "seq": int(req.get("seq", 0))}
            try:
                resp = self._blood_event(wire)
                self._validate(wire, resp)
                self.fallback.event(wire)   # keep fallback state in sync
                return resp
            except Exception:
                if self.proc is not None:
                    try:
                        self.proc.kill()
                    except Exception:
                        pass
                    self.proc = None
                return self.fallback.event(wire)

    def close(self):
        if self.proc is not None and self.proc.poll() is None:
            try:
                self.event({"kind": "shutdown"})
            except Exception:
                self.proc.kill()
            self.proc = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
