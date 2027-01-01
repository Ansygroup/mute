#!/usr/bin/env python3
"""Synthetic tests for the Zero resident service. Run:
python3 -m unittest -v   (from this folder)"""
import base64
import http.client
import json
import os
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
import unittest

from zero_resident import (MAX_BODY_BYTES, TOKEN_HEADER, AuthError,
                           _PipelineWorker,
                           ensure_token, load_token, make_server,
                           rotate_token, token_path, validate_bind_host)

_DEFAULT_TOKEN = object()   # request() sends the real token by default

W, H = 192, 384
MARKER = "SECRET-MARKER-9f3b7-do-not-log"


def frame(blocks=()):
    buf = bytearray([40]) * (W * H)
    for x, y, w, h, v in blocks:
        for row in range(y, min(y + h, H)):
            buf[row * W + x: row * W + x + w] = bytes([v]) * w
    return base64.b64encode(bytes(buf)).decode()


BASE = frame([(10, 10, 60, 30, 120)])
PRIVATE = [[20, 300, 80, 40]]
PRIV_CHANGED = frame([(10, 10, 60, 30, 120), (20, 300, 80, 40, 250)])
BOTH_CHANGED = frame([(0, 150, W, 160, 220), (20, 300, 80, 40, 250)])


class ResidentTest(unittest.TestCase):
    def setUp(self):
        self.logs = []
        self._tmp = tempfile.TemporaryDirectory()
        self.state_dir = os.path.join(self._tmp.name, "state")
        self.server = make_server("127.0.0.1", 0, log=self.logs.append,
                                  state_dir=self.state_dir)
        self.token = load_token(self.state_dir)   # synthetic, never printed
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=lambda: self.server.serve_forever(0.02),
                                       daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.server.worker.close()
        self._tmp.cleanup()

    def request(self, method, path, body=None, ctype="application/json",
                raw=False, token=_DEFAULT_TOKEN):
        conn = http.client.HTTPConnection("127.0.0.1", self.port,
                                          timeout=5)
        headers = {"Content-Type": ctype} if ctype else {}
        if token is _DEFAULT_TOKEN:
            token = self.token
        if token is not None:
            headers[TOKEN_HEADER] = token
        data = body if raw or body is None else json.dumps(body).encode()
        conn.request(method, path, data, headers)
        resp = conn.getresponse()
        payload = resp.read()
        conn.close()
        return resp.status, payload

    def decide(self, payload):
        status, payload_bytes = self.request("POST", "/decide", payload)
        return status, json.loads(payload_bytes)

    # -- bind / loopback ----------------------------------------------
    def test_non_loopback_bind_rejected_before_socket(self):
        for host in ("0.0.0.0", "192.168.1.10", "10.0.0.5", "",
                     "example.com", "127.0.0.2", None, 123):
            with self.assertRaises(ValueError, msg=repr(host)):
                validate_bind_host(host)
            with self.assertRaises(ValueError, msg=repr(host)):
                make_server(host, 0, log=lambda line: None,
                            state_dir=self.state_dir)

    def test_bound_address_is_loopback(self):
        self.assertEqual(self.server.server_address[0], "127.0.0.1")

    # -- per-install local auth ----------------------------------------
    # Token values are synthetic (temp state dir) and are never
    # printed; assertions compare in-process only.
    def test_token_file_generated_0600_in_0700_state_dir(self):
        path = token_path(self.state_dir)
        self.assertEqual(stat.S_IMODE(os.lstat(path).st_mode), 0o600)
        self.assertEqual(
            stat.S_IMODE(os.lstat(self.state_dir).st_mode) & 0o777, 0o700)
        self.assertGreaterEqual(len(self.token), 32)
        # Second ensure/start reuses the same per-install token.
        self.assertEqual(ensure_token(self.state_dir), path)
        self.assertEqual(load_token(self.state_dir), self.token)

    def test_correct_token_accepted(self):
        self.assertEqual(self.request("GET", "/health")[0], 200)
        status, trace = self.decide({"text": "fix this python bug"})
        self.assertEqual(status, 200)
        self.assertEqual(trace["model"], "Zero")

    def test_no_token_rejected_everywhere(self):
        for method, path, body in (("GET", "/health", None),
                                   ("POST", "/decide", {"text": "hi"}),
                                   ("GET", "/nope", None),
                                   ("PUT", "/decide", {})):
            status, payload = self.request(method, path, body, token=None)
            self.assertEqual(status, 401, (method, path))
            self.assertEqual(json.loads(payload), {"error": "unauthorized"})

    def test_wrong_token_rejected(self):
        wrong = "x" * len(self.token)
        for method, path, body in (("GET", "/health", None),
                                   ("POST", "/decide", {"text": "hi"})):
            status, payload = self.request(method, path, body, token=wrong)
            self.assertEqual(status, 401, (method, path))
            self.assertNotIn(wrong.encode(), payload)
            self.assertNotIn(self.token.encode(), payload)

    def test_duplicate_token_header_rejected(self):
        with socket.create_connection(("127.0.0.1", self.port),
                                      timeout=5) as sock:
            sock.sendall(
                ("GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n"
                 "%s: %s\r\n%s: %s\r\nConnection: close\r\n\r\n"
                 % (TOKEN_HEADER, self.token,
                    TOKEN_HEADER, self.token)).encode())
            response = sock.recv(4096)
        self.assertIn(b" 401 ", response.split(b"\r\n", 1)[0])
        self.assertNotIn(self.token.encode(), response)

    def test_rotation_invalidates_old_token(self):
        old = self.token
        self.assertEqual(self.request("GET", "/health", token=old)[0], 200)
        path = rotate_token(self.state_dir)
        new = load_token(self.state_dir)
        self.assertNotEqual(new, old)
        self.assertEqual(stat.S_IMODE(os.lstat(path).st_mode), 0o600)
        # Running server picks rotation up immediately.
        self.assertEqual(self.request("GET", "/health", token=old)[0], 401)
        status, _ = self.request("POST", "/decide", {"text": "hi"},
                                 token=old)
        self.assertEqual(status, 401)
        self.assertEqual(self.request("GET", "/health", token=new)[0], 200)
        self.token = new

    def test_rotate_cli_never_prints_token(self):
        here = os.path.dirname(os.path.abspath(__file__))
        old = self.token
        out = subprocess.run(
            [sys.executable, os.path.join(here, "zero_resident.py"),
             "--rotate-token", "--state-dir", self.state_dir],
            capture_output=True, text=True, timeout=10)
        self.assertEqual(out.returncode, 0, out.stderr)
        new = load_token(self.state_dir)
        self.assertNotEqual(new, old)
        for text in (out.stdout, out.stderr):
            self.assertNotIn(old, text)
            self.assertNotIn(new, text)
        self.assertEqual(self.request("GET", "/health", token=old)[0], 401)
        self.assertEqual(self.request("GET", "/health", token=new)[0], 200)
        self.token = new

    def test_permissive_token_file_refused_at_startup(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = os.path.join(tmp, "state")
            path = ensure_token(state)
            token = load_token(state)
            os.chmod(path, 0o644)
            with self.assertRaises(AuthError) as ctx:
                make_server("127.0.0.1", 0, log=lambda line: None,
                            state_dir=state)
            self.assertIn("0600", str(ctx.exception))
            self.assertNotIn(token, str(ctx.exception))
            with self.assertRaises(AuthError):
                load_token(state)

    def test_permissive_token_file_mid_run_fails_closed(self):
        path = token_path(self.state_dir)
        os.chmod(path, 0o640)
        try:
            status, payload = self.request("GET", "/health")
            self.assertEqual(status, 503)
            self.assertEqual(json.loads(payload),
                             {"error": "auth_unavailable"})
            status, _ = self.request("POST", "/decide", {"text": "hi"})
            self.assertEqual(status, 503)
        finally:
            os.chmod(path, 0o600)
        self.assertEqual(self.request("GET", "/health")[0], 200)

    def test_missing_token_file_mid_run_fails_closed_not_regenerated(self):
        path = token_path(self.state_dir)
        os.unlink(path)
        status, payload = self.request("POST", "/decide", {"text": "hi"})
        self.assertEqual(status, 503)
        self.assertEqual(json.loads(payload), {"error": "auth_unavailable"})
        self.assertFalse(os.path.exists(path))   # no silent regeneration

    def test_missing_token_load_and_permissive_state_dir_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = os.path.join(tmp, "state")
            os.mkdir(state, 0o700)
            with self.assertRaises(AuthError):
                load_token(state)                # missing: no generation
            self.assertFalse(os.path.exists(token_path(state)))
            os.chmod(state, 0o755)
            with self.assertRaises(AuthError):
                make_server("127.0.0.1", 0, log=lambda line: None,
                            state_dir=state)

    def test_malformed_token_file_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = os.path.join(tmp, "state")
            path = ensure_token(state)
            with open(path, "w") as f:
                f.write("short\n")
            os.chmod(path, 0o600)
            with self.assertRaises(AuthError):
                make_server("127.0.0.1", 0, log=lambda line: None,
                            state_dir=state)
            # Rotation is the remedy and produces a working token.
            rotate_token(state)
            self.assertGreaterEqual(len(load_token(state)), 32)

    def test_token_never_echoed_in_responses_or_logs(self):
        bodies = [self.request("GET", "/health")[1],
                  self.request("POST", "/decide",
                               {"text": "python bug"})[1],
                  self.request("GET", "/health", token=None)[1],
                  self.request("GET", "/health", token="y" * 43)[1],
                  self.request("POST", "/decide",
                               b'{"text": ', raw=True)[1]]
        for body in bodies:
            self.assertNotIn(self.token.encode(), body)
        deadline = time.time() + 2
        while len(self.logs) < len(bodies) and time.time() < deadline:
            time.sleep(0.01)
        self.assertNotIn(self.token, "\n".join(self.logs))

    # -- happy path ----------------------------------------------------
    def test_health_ok_and_counts(self):
        status, body = self.request("GET", "/health")
        health = json.loads(body)
        self.assertEqual(status, 200)
        self.assertEqual(health["status"], "ok")
        self.assertEqual(health["model"], "Zero")
        self.decide({"text": "fix this python bug"})
        status, body = self.request("GET", "/health")
        health = json.loads(body)
        self.assertEqual(health["events"], 1)
        self.assertGreaterEqual(health["requests"], 2)

    def test_arabic_decide_ack_first(self):
        status, trace = self.decide(
            {"text": "صلح خطأ الكود في بايثون من فضلك"})
        self.assertEqual(status, 200)
        self.assertEqual(trace["model"], "Zero")
        self.assertEqual(trace["steps"][0]["step"], "instant_ack")
        self.assertEqual(trace["ack"]["language"], "ar")
        self.assertLessEqual(len(trace["experts"]["specialists"]), 2)

    # -- streaming early ack (/decide-stream) --------------------------
    def stream_lines(self, payload, conn=None):
        own = conn is None
        conn = conn or http.client.HTTPConnection("127.0.0.1", self.port,
                                                  timeout=5)
        conn.request("POST", "/decide-stream",
                     json.dumps(payload).encode(),
                     {"Content-Type": "application/json",
                      TOKEN_HEADER: self.token})
        resp = conn.getresponse()
        lines = []
        while True:
            line = resp.readline()
            if not line:
                break
            lines.append(json.loads(line))
        if own:
            conn.close()
        return resp.status, resp.getheader("Content-Type"), lines

    def test_stream_ack_line_first_then_trace(self):
        status, ctype, lines = self.stream_lines(
            {"text": "fix this python bug", "frame_b64": BASE,
             "width": W, "height": H})
        self.assertEqual(status, 200)
        self.assertEqual(ctype, "application/x-ndjson")
        self.assertEqual([line["type"] for line in lines],
                         ["ack", "trace"])
        self.assertEqual(lines[0]["ack"], lines[1]["trace"]["ack"])
        self.assertEqual(lines[1]["trace"]["model"], "Zero")
        self.assertEqual(lines[1]["trace"]["steps"][0]["step"],
                         "instant_ack")

    def test_stream_arabic_ack_first(self):
        status, _, lines = self.stream_lines(
            {"text": "أبغى أشوف إشعارات الجوال وبطارية الهاتف"})
        self.assertEqual(status, 200)
        self.assertEqual(lines[0]["type"], "ack")
        self.assertEqual(lines[0]["ack"]["language"], "ar")
        self.assertEqual(lines[1]["trace"]["ack"]["language"], "ar")

    def test_stream_requires_auth_and_post(self):
        status, payload = self.request(
            "POST", "/decide-stream", {"text": "hi"}, token=None)
        self.assertEqual(status, 401)
        self.assertEqual(json.loads(payload), {"error": "unauthorized"})
        self.assertEqual(self.request("GET", "/decide-stream")[0], 405)
        status, payload = self.request(
            "POST", "/decide-stream", {"text": "hi", "bogus": 1})
        self.assertEqual(status, 400)

    def test_stream_keep_alive_second_request(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port,
                                          timeout=5)
        try:
            for _ in range(2):
                status, _, lines = self.stream_lines(
                    {"text": "check the phone battery"}, conn=conn)
                self.assertEqual(status, 200)
                self.assertEqual([line["type"] for line in lines],
                                 ["ack", "trace"])
        finally:
            conn.close()

    def test_worker_skips_precancelled_decision_deterministically(self):
        worker = _PipelineWorker("iphone11_4gb", ":memory:", None)
        worker.start_and_wait()
        try:
            cancelled = threading.Event()
            cancelled.set()
            done = []
            worker.submit({"text": "stale request"},
                          on_done=done.append, cancelled=cancelled)
            trace = worker.decide({"text": "fix this python bug"})
            self.assertEqual(trace["model"], "Zero")
            self.assertEqual(worker.skipped_cancelled, 1)
            self.assertEqual(worker.events, 1)   # stale never ran
            self.assertIsInstance(done[0], ConnectionAbortedError)
        finally:
            worker.close()

    def test_stream_disconnected_queued_clients_are_skipped(self):
        # Stale clients disconnect while queued behind the single
        # worker: their decisions must be skipped, not run, and the
        # next live client still gets ack+trace.
        def health():
            status, payload = self.request("GET", "/health")
            self.assertEqual(status, 200)
            return json.loads(payload)

        before = health()
        body = json.dumps({"text": "check the screen",
                           "frame_b64": BASE,
                           "width": W, "height": H}).encode()
        stale = []
        for _ in range(16):
            sock = socket.create_connection(("127.0.0.1", self.port),
                                            timeout=5)
            sock.sendall(
                b"POST /decide-stream HTTP/1.1\r\nHost: 127.0.0.1\r\n"
                b"Content-Type: application/json\r\n"
                + TOKEN_HEADER.encode() + b": " + self.token.encode()
                + b"\r\nContent-Length: " + str(len(body)).encode()
                + b"\r\n\r\n" + body)
            stale.append(sock)
        time.sleep(0.01)      # handlers queue up behind the worker
        for sock in stale:
            sock.close()
        status, _, lines = self.stream_lines(
            {"text": "أبغى أشوف بطارية الهاتف"})
        self.assertEqual(status, 200)
        self.assertEqual([line["type"] for line in lines],
                         ["ack", "trace"])
        deadline = time.monotonic() + 2
        after = health()
        while (after["skipped_cancelled"]
               - before["skipped_cancelled"] < 1
               and time.monotonic() < deadline):
            time.sleep(0.02)
            after = health()
        self.assertGreaterEqual(
            after["skipped_cancelled"] - before["skipped_cancelled"], 1)
        # Most stale decisions never ran: events grew by far less
        # than 16 stale + 1 live.
        self.assertLess(after["events"] - before["events"], 17)

    # -- malformed / oversized / strict shape --------------------------
    def test_malformed_json_400_no_echo(self):
        status, body = self.request(
            "POST", "/decide",
            ('{"text": "' + MARKER).encode(), raw=True)
        self.assertEqual(status, 400)
        self.assertNotIn(MARKER.encode(), body)

    def test_oversized_body_413(self):
        status, _ = self.request("POST", "/decide",
                                 b"x" * (MAX_BODY_BYTES + 1), raw=True)
        self.assertEqual(status, 413)

    def test_unknown_field_and_wrong_types_400(self):
        for payload in ({"text": "hi", "surprise": 1},
                        {"text": 42},
                        {"text": "x" * 4001},
                        {"text": "hi", "online": "yes"},
                        {"text": "hi", "private_rects": [[0, 0, 1]]},
                        {"text": "hi", "private_rects": [[0, 0, 1.5, 2]]},
                        {"text": "hi", "battery_pct": [50]},
                        ["not", "an", "object"]):
            status, body = self.decide(payload)
            self.assertEqual(status, 400, payload)
            self.assertIn("error", body)

    def test_duplicate_keys_400(self):
        status, _ = self.request(
            "POST", "/decide",
            b'{"text": "a", "text": "b"}', raw=True)
        self.assertEqual(status, 400)

    def test_wrong_content_type_415(self):
        status, _ = self.request("POST", "/decide", b"{}",
                                 ctype="text/plain", raw=True)
        self.assertEqual(status, 415)

    def test_deeply_nested_json_400_and_server_survives(self):
        status, _ = self.request("POST", "/decide",
                                 b"[" * 5000 + b"]" * 5000, raw=True)
        self.assertEqual(status, 400)
        status, _ = self.request("GET", "/health")
        self.assertEqual(status, 200)

    def test_frame_validation(self):
        for payload in (
                {"frame_b64": "!!!not-base64!!!", "width": W, "height": H},
                {"frame_b64": BASE, "width": 10, "height": 10},
                {"frame_b64": BASE, "width": True, "height": H},
                {"frame_b64": BASE, "width": 2000, "height": 2000}):
            status, _ = self.decide(payload)
            self.assertEqual(status, 400, payload)

    def test_unknown_route_and_method(self):
        self.assertEqual(self.request("GET", "/nope")[0], 404)
        self.assertEqual(self.request("GET", "/decide")[0], 405)
        self.assertEqual(self.request("POST", "/health", {})[0], 405)
        self.assertEqual(self.request("PUT", "/decide", {})[0], 405)

    # -- pipeline boundary hardening, inherited ------------------------
    def test_nan_inf_text_bool_battery_never_crash_or_unlimited(self):
        for raw in (b'{"text": "python bug", "battery_pct": NaN}',
                    b'{"text": "python bug", "battery_pct": Infinity}',
                    b'{"text": "python bug", "battery_pct": "full"}',
                    b'{"text": "python bug", "battery_pct": true}'):
            status, body = self.request("POST", "/decide", raw, raw=True)
            self.assertEqual(status, 200, raw)
            trace = json.loads(body)
            self.assertTrue(trace["experts"]["battery_unknown"], raw)
            self.assertEqual(trace["experts"]["specialists"], [], raw)
            self.assertNotIn(b"NaN", body)
            self.assertNotIn(b"Infinity", body)

    def test_invalid_complexity_treated_as_simple(self):
        status, body = self.request(
            "POST", "/decide",
            b'{"text": "python bug", "complexity": NaN}', raw=True)
        self.assertEqual(status, 200)
        trace = json.loads(body)
        self.assertEqual(trace["experts"]["complexity"], 0.0)
        self.assertFalse(trace["escalation"]["escalate_to_big_zero"])

    def test_nan_consent_expiry_fail_closed(self):
        self.decide({"text": "python function bug note", "remember": True})
        status, body = self.request(
            "POST", "/decide",
            b'{"text": "python bug", "consent": {"granted": true,'
            b' "scopes": ["aggregates"], "expires_at": NaN}}', raw=True)
        self.assertEqual(status, 200)
        trace = json.loads(body)
        self.assertFalse(trace["sync"]["allowed"])
        self.assertEqual(trace["sync"]["bytes"], 0)

    def test_private_only_change_no_vision_no_provider(self):
        self.decide({"text": "bank", "frame_b64": BASE, "width": W,
                     "height": H, "tree_text": "bank",
                     "private_rects": PRIVATE})
        status, trace = self.decide(
            {"text": "bank", "frame_b64": PRIV_CHANGED, "width": W,
             "height": H, "tree_text": "bank", "private_rects": PRIVATE,
             "complexity": 0.95})
        self.assertEqual(status, 200)
        self.assertFalse(trace["vision"]["needed"], trace["vision"])
        self.assertFalse(trace["vision"]["provider_allowed"])
        self.assertFalse(trace["escalation"]["escalate_to_big_zero"])

    def test_sticky_private_blocks_provider_after_rect_removed(self):
        self.decide({"text": "bank", "frame_b64": BASE, "width": W,
                     "height": H, "tree_text": "bank",
                     "private_rects": PRIVATE})
        status, trace = self.decide(
            {"text": "zzzqqq unknown", "frame_b64": BOTH_CHANGED,
             "width": W, "height": H, "tree_text": "x",
             "private_rects": [], "complexity": 0.95})
        self.assertEqual(status, 200)
        self.assertTrue(trace["vision"]["needed"], trace["vision"])
        self.assertGreater(trace["vision"]["sticky_private_tiles"], 0)
        self.assertFalse(trace["vision"]["provider_allowed"])
        self.assertTrue(trace["vision"]["must_mask_private"])
        self.assertFalse(trace["escalation"]["escalate_to_big_zero"])

    # -- no payload in logs --------------------------------------------
    def test_no_payload_or_query_in_logs(self):
        self.decide({"text": MARKER + " python bug"})
        self.request("POST", "/decide?leak=" + MARKER,
                     {"text": MARKER})
        self.request("POST", "/decide",
                     ('{"text": "' + MARKER).encode(), raw=True)
        self.request("GET", "/health?x=" + MARKER)
        deadline = time.time() + 2      # log line lands after body
        while len(self.logs) < 4 and time.time() < deadline:
            time.sleep(0.01)
        joined = "\n".join(self.logs)
        self.assertNotIn(MARKER, joined)
        self.assertIn("route=/decide", joined)
        self.assertIn("route=/health", joined)

    def test_error_bodies_are_fixed_codes(self):
        status, body = self.decide({"text": MARKER, "bogus": MARKER})
        self.assertEqual(status, 400)
        self.assertNotIn(MARKER.encode(), json.dumps(body).encode())

    # -- concurrency / lifecycle ---------------------------------------
    def test_concurrent_requests_all_succeed(self):
        results = []

        def worker(n):
            status, _ = self.decide({"text": "python bug %d" % n})
            results.append(status)

        threads = [threading.Thread(target=worker, args=(i,))
                   for i in range(24)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=10)
        self.assertEqual(sorted(results), [200] * 24)

    def test_graceful_shutdown_on_sigterm(self):
        here = os.path.dirname(os.path.abspath(__file__))
        with tempfile.TemporaryDirectory() as tmp:
            state = os.path.join(tmp, "state")
            proc = subprocess.Popen(
                [sys.executable, os.path.join(here, "zero_resident.py"),
                 "--host", "127.0.0.1", "--port", "0",
                 "--state-dir", state],
                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
            try:
                line = proc.stderr.readline()
                port = int(line.split("listening on ", 1)[1]
                           .split()[0].rsplit(":", 1)[1])
                token = load_token(state)   # first start generated it
                self.assertNotIn(token, line)
                conn = http.client.HTTPConnection("127.0.0.1", port,
                                                  timeout=5)
                conn.request("GET", "/health")
                self.assertEqual(conn.getresponse().status, 401)
                conn.close()
                conn = http.client.HTTPConnection("127.0.0.1", port,
                                                  timeout=5)
                conn.request("GET", "/health", None,
                             {TOKEN_HEADER: token})
                self.assertEqual(conn.getresponse().status, 200)
                conn.close()
                t0 = time.perf_counter()
                proc.send_signal(signal.SIGTERM)
                rc = proc.wait(timeout=5)
                self.assertEqual(rc, 0)
                self.assertLess(time.perf_counter() - t0, 2.0)
            finally:
                if proc.poll() is None:
                    proc.kill()

    def test_cli_refuses_non_loopback_host(self):
        here = os.path.dirname(os.path.abspath(__file__))
        out = subprocess.run(
            [sys.executable, os.path.join(here, "zero_resident.py"),
             "--host", "0.0.0.0", "--port", "0",
             "--state-dir", self.state_dir],
            capture_output=True, text=True, timeout=10)
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("loopback", out.stderr)

    def test_cli_refuses_permissive_token_with_clear_error(self):
        here = os.path.dirname(os.path.abspath(__file__))
        with tempfile.TemporaryDirectory() as tmp:
            state = os.path.join(tmp, "state")
            path = ensure_token(state)
            token = load_token(state)
            os.chmod(path, 0o644)
            out = subprocess.run(
                [sys.executable, os.path.join(here, "zero_resident.py"),
                 "--host", "127.0.0.1", "--port", "0",
                 "--state-dir", state],
                capture_output=True, text=True, timeout=10)
            self.assertNotEqual(out.returncode, 0)
            self.assertIn("0600", out.stderr)
            self.assertIn("refusing to serve", out.stderr)
            self.assertNotIn(token, out.stderr)
            self.assertNotIn(token, out.stdout)


class SupervisorTest(unittest.TestCase):
    """--supervised: one crash must not take the pipeline down.
    SIGKILL the server child -> supervisor restarts it on the same
    port/token; SIGHUP -> reload with a fresh child; SIGTERM ->
    clean exit 0. Synthetic, loopback, temp state dir."""

    def test_crash_restart_reload_and_clean_stop(self):
        here = os.path.dirname(os.path.abspath(__file__))
        with tempfile.TemporaryDirectory() as tmp:
            state_dir = os.path.join(tmp, "state")
            sock = socket.socket()
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
            sock.close()
            proc = subprocess.Popen(
                [sys.executable, os.path.join(here, "zero_resident.py"),
                 "--supervised", "--host", "127.0.0.1",
                 "--port", str(port), "--state-dir", state_dir],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                token = None
                deadline = time.time() + 10
                while token is None and time.time() < deadline:
                    try:
                        token = load_token(state_dir)
                    except AuthError:
                        time.sleep(0.01)
                self.assertIsNotNone(token)

                def health():
                    conn = http.client.HTTPConnection("127.0.0.1", port,
                                                      timeout=2)
                    conn.request("GET", "/health", None,
                                 {TOKEN_HEADER: token})
                    resp = conn.getresponse()
                    data = resp.read()
                    conn.close()
                    self.assertEqual(resp.status, 200)
                    return json.loads(data)

                def wait_health():
                    deadline = time.time() + 10
                    while time.time() < deadline:
                        try:
                            return health()
                        except (OSError, http.client.HTTPException,
                                AssertionError):
                            time.sleep(0.01)
                    self.fail("health did not recover")

                first = wait_health()
                self.assertIn("pid", first)
                self.assertIn("blood_pid", first)
                os.kill(first["pid"], signal.SIGKILL)
                second = wait_health()
                self.assertNotEqual(second["pid"], first["pid"])
                os.kill(proc.pid, signal.SIGHUP)
                deadline = time.time() + 10
                third = second
                while third["pid"] == second["pid"] \
                        and time.time() < deadline:
                    time.sleep(0.01)
                    third = wait_health()
                self.assertNotEqual(third["pid"], second["pid"])
            finally:
                proc.send_signal(signal.SIGTERM)
                self.assertEqual(proc.wait(timeout=10), 0)


if __name__ == "__main__":
    unittest.main()
