#!/usr/bin/env python3
"""Zero resident decision service: long-lived, loopback-only.

Why: spawning a Python sidecar per Mute request cost ~82-162 ms
(measured earlier) while the routing decision itself is sub-2 ms.
This keeps one ZeroPipeline alive in one process and answers over
127.0.0.1 HTTP, so the per-request cost is the decision plus a
loopback round trip, not an interpreter start.

Original code, stdlib only. It imports (never copies or edits)
../zero-pipeline/zero_pipeline.py. Safety shape:

  * Bind is fail-closed: only "127.0.0.1", "::1" or "localhost" are
    accepted, anything else raises before a socket exists; after
    bind the actual address is re-checked with ipaddress.is_loopback.
  * No egress: this process makes no outbound connections at all.
  * Strict JSON boundary: body size cap, content-type check, no
    chunked bodies, duplicate keys rejected, unknown fields rejected,
    strict types/lengths per field. Scalar battery/complexity values
    (NaN, inf, bool, text) are passed through to the pipeline, whose
    boundary hardening already treats them conservatively (critical /
    simple) instead of crashing or reading them as unlimited.
  * Per-install local auth: every request (incl. /health) must carry
    the token from a 0600 file in a 0700 state dir (default
    .zero-resident-state/ under this module dir, gitignored;
    --state-dir / state_dir= to configure) in the X-Zero-Token
    header, compared in constant time. First start generates the
    token atomically; the file is re-validated on every request, so
    rotation (--rotate-token) invalidates the old token immediately
    and a missing/unreadable/malformed/wrong-permissions token file
    fails closed (startup refuses; mid-run requests get 503). The
    token value is never logged, echoed, or printed.
  * No payload in logs: log lines carry route name, status, byte
    counts and duration only -- never body, query string, headers or
    user text. Error bodies are fixed codes, never echoes.
  * Responses are dumped with allow_nan=False, so a non-finite value
    can never leak into output JSON.
  * Decisions run on one dedicated worker thread that owns the
    pipeline: its screen-diff state (incl. sticky private tiles) is
    sequential by design, and its sqlite store is thread-bound, so
    the pipeline is constructed and used only on that thread.
  * Graceful shutdown on SIGTERM/SIGINT (and server.shutdown()).

Endpoints: GET /health, POST /decide, POST /decide-stream (same
auth/validation; chunked NDJSON: the instant ack line is flushed
first, as soon as the pipeline stamps it, then the full trace line
-- so the user sees the ack without waiting for Blood/vision/
routing). A stream client that disconnects while its decision is
still queued cancels it: the worker skips the stale decision
(counted as skipped_cancelled in /health) instead of delaying the
next live client. A decision already running is not interrupted.
Everything else 404/405.
This decides; it does not generate answers or run a model. Zero is
the only visible model name.
"""
import base64
import binascii
import hmac
import ipaddress
import json
import os
import queue
import re
import select
import secrets
import signal
import socket
import subprocess
import stat
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

_HERE = os.path.dirname(os.path.abspath(__file__))
_PIPELINE_DIR = os.path.join(os.path.dirname(_HERE), "zero-pipeline")
if _PIPELINE_DIR not in sys.path:
    sys.path.insert(0, _PIPELINE_DIR)

from zero_pipeline import ZeroPipeline          # noqa: E402
from zero_sync import Consent                   # noqa: E402

__all__ = ["make_server", "validate_bind_host", "validate_decide_payload",
           "PayloadError", "MAX_BODY_BYTES", "AuthError", "TOKEN_HEADER",
           "default_state_dir", "token_path", "ensure_token",
           "load_token", "rotate_token", "run_supervised"]

TOKEN_HEADER = "X-Zero-Token"
TOKEN_FILENAME = "auth-token"
DEFAULT_STATE_DIRNAME = ".zero-resident-state"
_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{32,128}$")

LOOPBACK_HOSTS = ("127.0.0.1", "::1", "localhost")
MAX_BODY_BYTES = 256 * 1024
MAX_TEXT_CHARS = 4000
MAX_TREE_CHARS = 8000
MAX_FRAME_PIXELS = 262144          # e.g. 512x512 grayscale, pre-base64
MAX_FRAME_SIDE = 1024
MAX_PRIVATE_RECTS = 64
MAX_RECT_COORD = 100000
MAX_SCOPES = 8

_FIELDS = frozenset({
    "text", "frame_b64", "width", "height", "tree_text",
    "tree_reliable", "private_rects", "battery_pct", "charging",
    "thermal", "online", "consent", "complexity", "remember",
})
_CONSENT_FIELDS = frozenset({"granted", "scopes", "expires_at"})


class PayloadError(ValueError):
    """Client payload rejected; str(self) is a fixed safe code."""


def validate_bind_host(host):
    """Fail closed: only literal loopback hosts may ever bind."""
    if not isinstance(host, str) or host.lower() not in LOOPBACK_HOSTS:
        raise ValueError("bind host must be loopback (127.0.0.1/::1/localhost)")
    return host.lower()


class AuthError(RuntimeError):
    """Local-auth state unusable; message is a fixed safe description
    (path/mode only, never the token value). Fail closed."""


def default_state_dir():
    """Default per-install state dir, under this module's folder.
    It holds the auth token and must never be committed (see
    .gitignore); deployments should point --state-dir at a private
    per-user directory outside any repo."""
    return os.path.join(_HERE, DEFAULT_STATE_DIRNAME)


def _resolve_state_dir(state_dir):
    if state_dir is None:
        return default_state_dir()
    if not isinstance(state_dir, (str, os.PathLike)) or not str(state_dir):
        raise AuthError("auth state directory path is invalid")
    return os.path.abspath(os.fspath(state_dir))


def token_path(state_dir=None):
    """Path of the token file (does not create or check anything)."""
    return os.path.join(_resolve_state_dir(state_dir), TOKEN_FILENAME)


def _check_owned(st, what, path):
    getuid = getattr(os, "getuid", None)
    if getuid is not None and st.st_uid != getuid():
        raise AuthError("%s %s is not owned by the current user; "
                        "refusing to serve" % (what, path))


def _check_state_dir(path, create=False):
    if create:
        try:
            os.makedirs(path, mode=0o700, exist_ok=True)
        except OSError as e:
            raise AuthError("cannot create auth state directory %s: %s"
                            % (path, e.strerror or "error")) from None
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        raise AuthError("auth state directory %s is missing; "
                        "refusing to serve" % path) from None
    except OSError as e:
        raise AuthError("auth state directory %s is unreadable: %s"
                        % (path, e.strerror or "error")) from None
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
        raise AuthError("auth state directory %s is not a real "
                        "directory; refusing to serve" % path)
    _check_owned(st, "auth state directory", path)
    if st.st_mode & 0o077:
        raise AuthError(
            "auth state directory %s has permissive mode %04o; "
            "require 0700 (chmod 700) or choose another --state-dir; "
            "refusing to serve" % (path, stat.S_IMODE(st.st_mode)))
    return path


def _read_token_file(path):
    """Load and fully validate the token file. Any problem raises
    AuthError: missing, symlink, non-regular, wrong owner, mode not
    exactly 0600, unreadable, or malformed content."""
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        raise AuthError("auth token file %s is missing; refusing to "
                        "serve (start once to generate it, or rotate)"
                        % path) from None
    except OSError as e:
        raise AuthError("auth token file %s is unreadable: %s"
                        % (path, e.strerror or "error")) from None
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
        raise AuthError("auth token file %s is not a regular file; "
                        "refusing to serve" % path)
    _check_owned(st, "auth token file", path)
    mode = stat.S_IMODE(st.st_mode)
    if mode != 0o600:
        raise AuthError(
            "auth token file %s has mode %04o; require exactly 0600 "
            "(chmod 600, then rotate if it was exposed); refusing to "
            "serve" % (path, mode))
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(path, flags)
    except OSError as e:
        raise AuthError("auth token file %s is unreadable: %s"
                        % (path, e.strerror or "error")) from None
    try:
        fst = os.fstat(fd)          # re-check the opened file (races)
        if (not stat.S_ISREG(fst.st_mode)
                or stat.S_IMODE(fst.st_mode) != 0o600
                or (fst.st_dev, fst.st_ino) != (st.st_dev, st.st_ino)):
            raise AuthError("auth token file %s changed while being "
                            "checked; refusing to serve" % path)
        _check_owned(fst, "auth token file", path)
        raw = os.read(fd, 256)
    finally:
        os.close(fd)
    try:
        token = raw.decode("ascii")
    except UnicodeDecodeError:
        raise AuthError("auth token file %s is malformed; refusing "
                        "to serve (rotate to replace it)" % path) from None
    if token.endswith("\n"):
        token = token[:-1]
    if not _TOKEN_RE.match(token):
        raise AuthError("auth token file %s is malformed; refusing "
                        "to serve (rotate to replace it)" % path)
    return token


def _fsync_dir(path):
    try:
        fd = os.open(path, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def _write_token(state_dir, token, replace):
    """Atomically install a 0600 token file. replace=False uses
    link() so first-start generation can never overwrite an existing
    token; replace=True (rotation) swaps atomically, so a running
    server sees the old or the new token, never a partial file."""
    path = os.path.join(state_dir, TOKEN_FILENAME)
    fd, tmp = tempfile.mkstemp(prefix=".auth-token.", dir=state_dir)
    try:
        os.fchmod(fd, 0o600)
        os.write(fd, token.encode("ascii") + b"\n")
        os.fsync(fd)
        os.close(fd)
        fd = None
        if replace:
            os.replace(tmp, path)
            tmp = None
        else:
            os.link(tmp, path)      # FileExistsError if already there
            os.unlink(tmp)
            tmp = None
        _fsync_dir(state_dir)
    finally:
        if fd is not None:
            os.close(fd)
        if tmp is not None:
            try:
                os.unlink(tmp)
            except OSError:
                pass
    return path


def ensure_token(state_dir=None):
    """First start: generate the per-install token if absent, else
    validate the existing one. Returns the token file path, never
    the token value. Raises AuthError (fail closed) if the state
    dir or an existing token file is unsafe."""
    state_dir = _check_state_dir(_resolve_state_dir(state_dir),
                                 create=True)
    path = os.path.join(state_dir, TOKEN_FILENAME)
    try:
        _read_token_file(path)
        return path
    except AuthError:
        if os.path.lexists(path):
            raise                   # exists but unsafe: never overwrite
    try:
        return _write_token(state_dir, secrets.token_urlsafe(32),
                            replace=False)
    except FileExistsError:         # concurrent first start won
        _read_token_file(path)
        return path
    except OSError as e:
        raise AuthError("cannot create auth token file %s: %s"
                        % (path, e.strerror or "error")) from None


def load_token(state_dir=None):
    """Client side (Mute, same user): read the token to send in the
    X-Zero-Token header. Never generates; missing/unsafe raises
    AuthError. Callers must not log or echo the returned value."""
    state_dir = _check_state_dir(_resolve_state_dir(state_dir))
    return _read_token_file(os.path.join(state_dir, TOKEN_FILENAME))


def rotate_token(state_dir=None):
    """Replace the token atomically; a running server re-validates
    per request, so the old token stops working immediately.
    Returns the token file path, never the token value. Rotation is
    also the remedy for a malformed/permissive token file, but a
    permissive state directory still refuses."""
    state_dir = _check_state_dir(_resolve_state_dir(state_dir),
                                 create=True)
    path = os.path.join(state_dir, TOKEN_FILENAME)
    try:
        old = _read_token_file(path)
    except AuthError:
        old = None
        if os.path.isdir(path) and not os.path.islink(path):
            raise AuthError("auth token path %s is a directory; "
                            "refusing to rotate" % path) from None
    token = secrets.token_urlsafe(32)
    while token == old:
        token = secrets.token_urlsafe(32)
    try:
        return _write_token(state_dir, token, replace=True)
    except OSError as e:
        raise AuthError("cannot rotate auth token file %s: %s"
                        % (path, e.strerror or "error")) from None


class _LocalAuth:
    """Per-request check. The token file is re-read and re-validated
    on every request (one small local file; measured in bench.py),
    which is what makes external rotation and mid-run tampering
    (deletion, chmod) take effect immediately, fail closed."""

    def __init__(self, state_dir=None):
        self.state_dir = _resolve_state_dir(state_dir)
        self.path = ensure_token(self.state_dir)   # first start / validate

    def check(self, provided_values):
        """-> "ok" | "unauthorized" | "unavailable"."""
        try:
            _check_state_dir(self.state_dir)
            expected = _read_token_file(self.path)
        except AuthError:
            return "unavailable"
        if len(provided_values) != 1:
            return "unauthorized"
        provided = provided_values[0]
        if not isinstance(provided, str) or len(provided) > 128:
            return "unauthorized"
        if hmac.compare_digest(provided.encode("utf-8", "replace"),
                               expected.encode("ascii")):
            return "ok"
        return "unauthorized"


def _is_int(x):
    return isinstance(x, int) and not isinstance(x, bool)


def _scalar(x):
    """Battery/complexity pass-through: scalars only, never containers.
    NaN/inf/bool/text are the pipeline's to sanitise conservatively."""
    return x is None or isinstance(x, (int, float, bool, str))


def validate_decide_payload(obj):
    """Strict shape/type check -> kwargs for ZeroPipeline.decide()."""
    if not isinstance(obj, dict):
        raise PayloadError("body_must_be_object")
    unknown = set(obj) - _FIELDS
    if unknown:
        raise PayloadError("unknown_field")

    text = obj.get("text", "")
    if not isinstance(text, str) or len(text) > MAX_TEXT_CHARS:
        raise PayloadError("text_invalid")

    tree_text = obj.get("tree_text")
    if tree_text is not None and (not isinstance(tree_text, str)
                                  or len(tree_text) > MAX_TREE_CHARS):
        raise PayloadError("tree_text_invalid")

    for name in ("tree_reliable", "charging", "online", "remember"):
        if name in obj and not isinstance(obj[name], bool):
            raise PayloadError(name + "_must_be_bool")

    thermal = obj.get("thermal", "nominal")
    if not isinstance(thermal, str) or len(thermal) > 32:
        raise PayloadError("thermal_invalid")

    battery = obj.get("battery_pct", 100)
    if not _scalar(battery) or (isinstance(battery, str)
                                and len(battery) > 32):
        raise PayloadError("battery_pct_invalid")
    complexity = obj.get("complexity")
    if not _scalar(complexity) or (isinstance(complexity, str)
                                   and len(complexity) > 32):
        raise PayloadError("complexity_invalid")

    rects = obj.get("private_rects") or []
    if not isinstance(rects, list) or len(rects) > MAX_PRIVATE_RECTS:
        raise PayloadError("private_rects_invalid")
    clean_rects = []
    for r in rects:
        if (not isinstance(r, list) or len(r) != 4
                or not all(_is_int(v) and abs(v) <= MAX_RECT_COORD
                           for v in r)):
            raise PayloadError("private_rect_invalid")
        clean_rects.append(tuple(r))

    frame, width, height = None, 0, 0
    if obj.get("frame_b64") is not None:
        width, height = obj.get("width"), obj.get("height")
        if (not _is_int(width) or not _is_int(height)
                or not 1 <= width <= MAX_FRAME_SIDE
                or not 1 <= height <= MAX_FRAME_SIDE
                or width * height > MAX_FRAME_PIXELS):
            raise PayloadError("frame_dimensions_invalid")
        raw = obj["frame_b64"]
        if not isinstance(raw, str):
            raise PayloadError("frame_b64_invalid")
        try:
            frame = base64.b64decode(raw, validate=True)
        except (binascii.Error, ValueError):
            raise PayloadError("frame_b64_invalid") from None
        if len(frame) != width * height:
            raise PayloadError("frame_size_mismatch")

    consent = None
    if obj.get("consent") is not None:
        c = obj["consent"]
        if not isinstance(c, dict) or set(c) - _CONSENT_FIELDS:
            raise PayloadError("consent_invalid")
        scopes = c.get("scopes") or []
        if (not isinstance(scopes, list) or len(scopes) > MAX_SCOPES
                or not all(isinstance(s, str) and len(s) <= 32
                           for s in scopes)):
            raise PayloadError("consent_scopes_invalid")
        expires = c.get("expires_at")
        if expires is not None and not isinstance(expires, (int, float)):
            raise PayloadError("consent_expires_invalid")
        # granted is True only if literally True (Consent enforces);
        # NaN/inf expiry fails closed inside zero-sync, never permanent.
        consent = Consent(granted=c.get("granted") is True,
                          scopes=scopes, expires_at=expires)

    return {
        "text": text, "frame": frame, "width": width, "height": height,
        "tree_text": tree_text,
        "tree_reliable": obj.get("tree_reliable", True),
        "private_rects": clean_rects, "battery_pct": battery,
        "charging": obj.get("charging", False), "thermal": thermal,
        "online": obj.get("online", True), "consent": consent,
        "complexity": complexity, "remember": obj.get("remember", False),
    }


def _no_duplicate_keys(pairs):
    obj = {}
    for k, v in pairs:
        if k in obj:
            raise PayloadError("duplicate_key")
        obj[k] = v
    return obj


def parse_body(raw):
    """JSON in, with NaN/Infinity literals preserved as floats so the
    pipeline boundary (not the parser) decides what they mean."""
    try:
        return json.loads(raw.decode("utf-8"),
                          object_pairs_hook=_no_duplicate_keys,
                          parse_constant=lambda s: float(
                              {"NaN": "nan", "Infinity": "inf",
                               "-Infinity": "-inf"}[s]))
    except PayloadError:
        raise
    except (ValueError, UnicodeDecodeError, RecursionError):
        raise PayloadError("malformed_json") from None



class _PipelineWorker(threading.Thread):
    """Owns the ZeroPipeline on one thread; decides serially.

    The pipeline's sqlite store is bound to its creating thread and
    its screen-diff state is sequential, so construction and every
    decide() happen here and nowhere else. Handlers submit kwargs
    and wait for the trace."""

    def __init__(self, device="iphone11_4gb", store_path=":memory:",
                 ram_budget_mb=None):
        super().__init__(daemon=True, name="zero-pipeline-worker")
        self._device, self._store_path = device, store_path
        self._ram_budget_mb = ram_budget_mb
        self._queue = queue.Queue()
        self._ready = threading.Event()
        self._start_error = None
        self.events = 0
        self.skipped_cancelled = 0  # queued decisions never run
        self.blood_pid = None      # resident Blood child, if spawned

    def start_and_wait(self):
        self.start()
        if not self._ready.wait(timeout=10):
            raise RuntimeError("pipeline worker did not start")
        if self._start_error is not None:
            raise self._start_error
        return self

    def run(self):
        try:
            pipeline = ZeroPipeline(self._device,
                                    store_path=self._store_path,
                                    ram_budget_mb=self._ram_budget_mb)
        except BaseException as e:      # surfaced to make_server caller
            self._start_error = e
            self._ready.set()
            return
        self._ready.set()
        while True:
            item = self._queue.get()
            if item is None:            # shutdown sentinel
                break
            kwargs, on_ack, on_done, cancelled = item
            if cancelled is not None and cancelled.is_set():
                # Client went away while queued: never run the stale
                # decision, so the next live client is not delayed.
                self.skipped_cancelled += 1
                on_done(ConnectionAbortedError("client_cancelled"))
                continue
            try:
                result = pipeline.decide(on_ack=on_ack, **kwargs)
            except BaseException as e:  # handler maps to fixed 500
                result = e
            self.events = pipeline.events
            self.blood_pid = pipeline.blood_pid
            on_done(result)
        pipeline.close()

    def submit(self, kwargs, on_ack=None, on_done=None, cancelled=None):
        """Queue one decision; on_ack(ack) fires on the worker thread
        the moment the pipeline stamps the instant ack (before Blood/
        vision/routing), on_done(trace_or_exception) at the end. If
        the optional cancelled Event is set before the worker starts
        this item, the decision is skipped entirely."""
        self._queue.put((kwargs, on_ack, on_done, cancelled))

    def decide(self, kwargs, on_ack=None):
        box, done = [], threading.Event()

        def _done(result):
            box.append(result)
            done.set()

        self.submit(kwargs, on_ack=on_ack, on_done=_done)
        if not done.wait(timeout=30):
            raise TimeoutError("pipeline worker unresponsive")
        result = box[0]
        if isinstance(result, BaseException):
            raise result
        return result

    def close(self):
        if self._started.is_set() and self.is_alive():
            self._queue.put(None)
            self.join(timeout=5)


class _Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, addr, handler, worker, log, auth):
        self.worker = worker
        self.log = log
        self.auth = auth
        self.state_dir = auth.state_dir
        self.token_path = auth.path
        self.started_at = time.monotonic()
        self.requests = 0
        self.errors = 0
        self._counter_lock = threading.Lock()
        super().__init__(addr, handler)

    def count(self, error=False):
        with self._counter_lock:
            self.requests += 1
            if error:
                self.errors += 1

    def handle_error(self, request, client_address):
        # A client that disconnects mid-stream is routine, not a
        # server fault: no traceback spam for reset/broken-pipe.
        if isinstance(sys.exc_info()[1],
                      (ConnectionResetError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


class _ServerV6(_Server):
    address_family = socket.AF_INET6


class _Handler(BaseHTTPRequestHandler):
    timeout = 5                 # a stalled client cannot pin a thread
    protocol_version = "HTTP/1.1"   # keep-alive; Content-Length always set
    server_version = "ZeroResident/1"
    sys_version = ""

    # -- plumbing -----------------------------------------------------
    def setup(self):
        super().setup()
        # Small request/response pairs: Nagle + delayed ACK otherwise
        # adds ~40 ms to keep-alive round trips (measured).
        self.request.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)

    def log_message(self, fmt, *args):   # silence default access log
        pass

    def _route(self):
        path = self.path.split("?", 1)[0]
        return path if path in ("/health", "/decide",
                                "/decide-stream") else "other"

    def _send(self, status, obj, started, body_bytes=0):
        try:
            payload = json.dumps(obj, allow_nan=False).encode()
        except ValueError:               # never emit NaN/inf
            status, payload = 500, b'{"error":"internal"}'
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)
        self.server.count(error=status >= 400)
        # Route name + status + sizes + duration only. No body, no
        # query string, no headers, no user text -- ever.
        self.server.log("route=%s status=%d req_bytes=%d resp_bytes=%d "
                        "ms=%.3f" % (self._route(), status, body_bytes,
                                     len(payload),
                                     (time.monotonic() - started) * 1000))

    def _fail(self, status, code, started, body_bytes=0):
        self._send(status, {"error": code}, started, body_bytes)

    def _authorize(self, started):
        """Every request needs the per-install token. Fixed-code
        errors only; the provided/expected values are never logged
        or echoed. Connection closes: an unauthenticated body is
        never read, so it cannot be parsed as the next request."""
        result = self.server.auth.check(
            self.headers.get_all(TOKEN_HEADER) or [])
        if result == "ok":
            return True
        self.close_connection = True
        if result == "unavailable":
            self._fail(503, "auth_unavailable", started)
        else:
            self._fail(401, "unauthorized", started)
        return False

    # -- endpoints ----------------------------------------------------
    def do_GET(self):
        started = time.monotonic()
        if not self._authorize(started):
            return
        if self._route() == "/health":
            self._send(200, {
                "status": "ok", "model": "Zero",
                "uptime_s": round(time.monotonic()
                                  - self.server.started_at, 3),
                "requests": self.server.requests,
                "errors": self.server.errors,
                "events": self.server.worker.events,
                "skipped_cancelled":
                    self.server.worker.skipped_cancelled,
                # Authenticated loopback only: pids let a supervisor /
                # operator verify which processes are alive (server +
                # resident Blood child) without scraping the process
                # table. No payload, no token material.
                "pid": os.getpid(),
                "blood_pid": self.server.worker.blood_pid,
            }, started)
        elif self._route() in ("/decide", "/decide-stream"):
            self._fail(405, "method_not_allowed", started)
        else:
            self._fail(404, "not_found", started)

    def do_POST(self):
        started = time.monotonic()
        if not self._authorize(started):
            return
        if self._route() not in ("/decide", "/decide-stream"):
            self._fail(404 if self._route() == "other"
                       else 405, "not_found" if self._route() == "other"
                       else "method_not_allowed", started)
            return
        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip()
        if ctype != "application/json":
            self._fail(415, "content_type_must_be_application_json", started)
            return
        if self.headers.get("Transfer-Encoding"):
            self._fail(400, "chunked_body_not_supported", started)
            return
        try:
            length = int(self.headers.get("Content-Length") or "")
        except ValueError:
            length = -1
        if length < 0:
            self._fail(411, "content_length_required", started)
            return
        if length > MAX_BODY_BYTES:
            self.close_connection = True
            self._fail(413, "body_too_large", started, length)
            return
        raw = self.rfile.read(length)
        if len(raw) != length:
            self._fail(400, "truncated_body", started, len(raw))
            return
        try:
            kwargs = validate_decide_payload(parse_body(raw))
        except PayloadError as e:
            self._fail(400, str(e), started, length)
            return
        if self._route() == "/decide-stream":
            self._decide_stream(kwargs, started, length)
            return
        try:
            trace = self.server.worker.decide(kwargs)
        except Exception:                    # fixed code, no detail leak
            self._fail(500, "internal", started, length)
            return
        self._send(200, trace, started, length)

    # -- streaming early ack -------------------------------------------
    def _write_chunk(self, obj):
        payload = json.dumps(obj, allow_nan=False).encode() + b"\n"
        self.wfile.write(("%x\r\n" % len(payload)).encode()
                         + payload + b"\r\n")
        self.wfile.flush()          # the ack must leave NOW, not buffered
        return len(payload)

    def _client_gone(self):
        """True if the stream client has disconnected. Peek only:
        pipelined bytes (next keep-alive request) mean alive and are
        never consumed. A half-closed write side also reads as gone
        -- normal HTTP clients do not half-close mid-response."""
        try:
            readable, _, _ = select.select([self.request], [], [], 0)
            if not readable:
                return False
            return self.request.recv(
                1, socket.MSG_PEEK | socket.MSG_DONTWAIT) == b""
        except BlockingIOError:
            return False
        except OSError:
            return True

    def _decide_stream(self, kwargs, started, body_bytes):
        """Chunked NDJSON: {"type":"ack",...} flushed the moment the
        pipeline stamps it, then {"type":"trace",...}. Same auth and
        validation as /decide (done by caller). If the decision fails
        before any ack, a plain fixed-code 500 is sent instead; after
        the ack, a fixed-code error line closes the stream. While
        waiting (queued behind the single worker, or running), the
        socket is peeked every 2 ms: a disconnected client cancels
        its still-queued decision so stale work never delays the
        next live client. The fast path is unchanged -- the ack
        event wakes the wait immediately, no polling delay added."""
        events = queue.Queue()
        cancelled = threading.Event()
        if self._client_gone():   # disconnected before even queueing
            cancelled.set()
        self.server.worker.submit(
            kwargs,
            on_ack=lambda ack: events.put(("ack", ack)),
            on_done=lambda result: events.put(("done", result)),
            cancelled=cancelled)
        sent, headers_sent, failed = 0, False, False
        try:
            while True:
                timeout = started + 30 - time.monotonic()
                if timeout <= 0:
                    raise queue.Empty
                try:
                    kind, value = events.get(
                        timeout=min(0.002, timeout))
                except queue.Empty:
                    if self._client_gone():
                        cancelled.set()
                        self.close_connection = True
                        self.server.count(error=False)
                        self.server.log(
                            "route=%s status=%d req_bytes=%d "
                            "resp_bytes=%d ms=%.3f"
                            % (self._route(), 499, body_bytes, sent,
                               (time.monotonic() - started) * 1000))
                        return
                    continue
                if kind == "done" and isinstance(value, BaseException) \
                        and not headers_sent:
                    self._fail(500, "internal", started, body_bytes)
                    return
                if not headers_sent:
                    self.send_response(200)
                    self.send_header("Content-Type",
                                     "application/x-ndjson")
                    self.send_header("Transfer-Encoding", "chunked")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.end_headers()
                    headers_sent = True
                if kind == "ack":
                    sent += self._write_chunk({"type": "ack", "ack": value})
                    continue
                if isinstance(value, BaseException):
                    failed = True
                    sent += self._write_chunk(
                        {"type": "error", "error": "internal"})
                else:
                    sent += self._write_chunk(
                        {"type": "trace", "trace": value})
                break
            self.wfile.write(b"0\r\n\r\n")
            self.wfile.flush()
        except queue.Empty:
            if not headers_sent:
                self._fail(500, "internal", started, body_bytes)
                return
            failed = True
            self.close_connection = True
        except (BrokenPipeError, ConnectionResetError, ValueError):
            # Client went away mid-stream (or unserialisable trace):
            # the decision itself still completed on the worker.
            failed = True
            self.close_connection = True
        self.server.count(error=failed)
        self.server.log("route=%s status=%d req_bytes=%d resp_bytes=%d "
                        "ms=%.3f" % (self._route(), 200, body_bytes, sent,
                                     (time.monotonic() - started) * 1000))

    # Other verbs: auth first, then fixed 405, no reflection.
    def _other_verb(self):
        started = time.monotonic()
        if self._authorize(started):
            self._fail(405, "method_not_allowed", started)
    do_PUT = do_DELETE = do_PATCH = do_HEAD = do_OPTIONS = _other_verb


def make_server(host="127.0.0.1", port=0, log=None,
                device="iphone11_4gb", store_path=":memory:",
                ram_budget_mb=None, state_dir=None):
    """Build (but do not start serving) a loopback-only resident
    server. Local auth is set up first (first start generates the
    0600 token file in state_dir; an unsafe existing token/state
    dir raises AuthError before any socket or worker exists). The
    pipeline worker thread starts immediately so a bad device
    profile fails here, not on the first request."""
    host = validate_bind_host(host)
    if not _is_int(port) or not 0 <= port <= 65535:
        raise ValueError("port must be an int in 0..65535")
    auth = _LocalAuth(state_dir)
    worker = _PipelineWorker(device, store_path, ram_budget_mb)
    if log is None:
        log = lambda line: print(line, file=sys.stderr, flush=True)  # noqa: E731
    cls = _ServerV6 if host == "::1" else _Server
    try:
        server = cls((host, port), _Handler, worker, log, auth)
    except BaseException:
        worker.close()
        raise
    try:
        worker.start_and_wait()
    except BaseException:
        server.server_close()
        worker.close()
        raise
    bound_ip = server.server_address[0]
    if not ipaddress.ip_address(bound_ip).is_loopback:
        server.server_close()
        worker.close()
        raise ValueError("bound address is not loopback; refusing to serve")
    return server


def run_supervised(host="127.0.0.1", port=8765, state_dir=None):
    """Supervise the resident server as a child process.

    Restart path (one crash must not take the pipeline down):
      * child killed / exits non-zero -> restarted after a bounded
        backoff (0.1 s doubling to a 2 s cap, reset after a child
        lives >= 30 s); more than 10 consecutive fast (<1 s) failures
        gives up with exit 1 instead of crash-looping forever.
      * SIGHUP -> reload: child is terminated gracefully and a fresh
        one started, picking up updated server/pipeline/Blood code
        and binary. The state dir (auth token) is unchanged, so the
        same token keeps working; in-memory pipeline state (graph
        store, screen-diff) resets, as on any restart.
      * SIGTERM/SIGINT -> forwarded to the child; supervisor exits 0
        once the child is reaped. A child exiting 0 on its own is
        treated as an intentional stop and is not resurrected.
    Use a fixed port: with port 0 each child picks a new ephemeral
    port and clients cannot find the replacement. Log lines carry
    pids/counts/reasons only -- never payload or token material."""
    host = validate_bind_host(host)
    if not _is_int(port) or not 0 <= port <= 65535:
        raise ValueError("port must be an int in 0..65535")
    cmd = [sys.executable, os.path.abspath(__file__),
           "--host", host, "--port", str(port)]
    if state_dir is not None:
        cmd += ["--state-dir", str(state_dir)]
    state = {"stop": None, "reload": False}

    def _on_stop(signum, frame):
        state["stop"] = signum

    def _on_reload(signum, frame):
        state["reload"] = True

    signal.signal(signal.SIGTERM, _on_stop)
    signal.signal(signal.SIGINT, _on_stop)
    if hasattr(signal, "SIGHUP"):
        signal.signal(signal.SIGHUP, _on_reload)

    def _terminate(child, signum=signal.SIGTERM):
        if child.poll() is None:
            try:
                child.send_signal(signum)
            except OSError:
                pass
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=5)

    backoff, restarts, fast_failures = 0.1, 0, 0
    while True:
        started = time.monotonic()
        child = subprocess.Popen(cmd)
        print("zero-resident supervisor: child pid=%d restarts=%d"
              % (child.pid, restarts), file=sys.stderr, flush=True)
        action = None
        while child.poll() is None:
            if state["stop"] is not None:
                action = "stop"
                break
            if state["reload"]:
                state["reload"] = False
                action = "reload"
                break
            time.sleep(0.02)
        lived = time.monotonic() - started
        if action == "stop":
            _terminate(child, state["stop"])
            print("zero-resident supervisor: stopped (child pid=%d "
                  "reaped, restarts=%d)" % (child.pid, restarts),
                  file=sys.stderr, flush=True)
            return 0
        if action == "reload":
            _terminate(child)
            restarts += 1
            fast_failures = 0
            print("zero-resident supervisor: reload complete, "
                  "starting fresh child (restarts=%d)" % restarts,
                  file=sys.stderr, flush=True)
            continue
        rc = child.returncode
        if rc == 0:
            print("zero-resident supervisor: child exited cleanly, "
                  "not restarting", file=sys.stderr, flush=True)
            return 0
        if lived >= 30:
            backoff, fast_failures = 0.1, 0
        elif lived < 1:
            fast_failures += 1
            if fast_failures > 10:
                print("zero-resident supervisor: giving up after %d "
                      "consecutive fast failures (last rc=%s)"
                      % (fast_failures, rc), file=sys.stderr, flush=True)
                return 1
        restarts += 1
        print("zero-resident supervisor: child pid=%d died rc=%s "
              "after %.2fs; restarting in %.1fs (restarts=%d)"
              % (child.pid, rc, lived, backoff, restarts),
              file=sys.stderr, flush=True)
        deadline = time.monotonic() + backoff
        while time.monotonic() < deadline and state["stop"] is None:
            time.sleep(0.02)
        if state["stop"] is not None:
            return 0
        backoff = min(2.0, backoff * 2)


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    host, port = "127.0.0.1", 8765
    state_dir = os.environ.get("ZERO_RESIDENT_STATE_DIR") or None
    rotate = False
    supervised = False
    while argv:
        flag = argv.pop(0)
        if flag == "--host" and argv:
            host = argv.pop(0)
        elif flag == "--port" and argv:
            port = int(argv.pop(0))
        elif flag == "--state-dir" and argv:
            state_dir = argv.pop(0)
        elif flag == "--rotate-token":
            rotate = True
        elif flag == "--supervised":
            supervised = True
        else:
            print("usage: zero_resident.py [--host 127.0.0.1] [--port N] "
                  "[--state-dir DIR] [--rotate-token] [--supervised]",
                  file=sys.stderr)
            return 2
    if supervised:
        # Restart-on-crash + SIGHUP reload; see run_supervised().
        return run_supervised(host, port, state_dir)
    if rotate:
        try:
            path = rotate_token(state_dir)
        except AuthError as e:
            print("zero-resident: %s" % e, file=sys.stderr, flush=True)
            return 1
        # Path only -- the token value is never printed.
        print("zero-resident token rotated; token file: %s "
              "(value not printed; old token is now invalid)" % path,
              file=sys.stderr, flush=True)
        return 0
    try:
        server = make_server(host, port, state_dir=state_dir)
    except AuthError as e:
        print("zero-resident: %s" % e, file=sys.stderr, flush=True)
        return 1

    def _stop(signum, frame):
        # shutdown() must not run in the serve_forever thread.
        threading.Thread(target=server.shutdown, daemon=True).start()
    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)

    bound = server.server_address
    print("zero-resident listening on %s:%d (loopback only, "
          "%s header required)" % (bound[0], bound[1], TOKEN_HEADER),
          file=sys.stderr, flush=True)
    try:
        server.serve_forever(poll_interval=0.05)
    finally:
        server.server_close()
        server.worker.close()
    print("zero-resident stopped cleanly", file=sys.stderr, flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
