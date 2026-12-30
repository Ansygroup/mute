#!/usr/bin/env python3
"""Verify Instinct's four resident-Blood critiques, locally, synthetic.

(a) Full-turn timing, not a micro-benchmark: one turn = persistent-
    connection POST /decide to the supervised resident service (auth
    revalidation + instant ack + Blood lane + vision gate + routing
    + escalation + sync decision) + a deterministic answer stub
    composed from the trace, timed client-side end to end, n=1000.
    Server-side ack_latency_ms / blood took_ms / total_ms are also
    recorded so the parts can be compared with the whole. Note: the
    ack travels inside the /decide response, so over HTTP the user
    sees it after the full turn, not before it; the in-process
    on_ack callback (section D) is the early-delivery hook.
(b) Isolation: stateful synthetic tasks back to back on one warm
    service -- secret block, Arabic ack, ask_confirm, private frame,
    consent, malformed/unauthenticated requests, critical battery --
    asserting none of it leaks into the next task. The one deliberate
    persistence, sticky-private tiles blocking provider sends after
    the private rectangle disappears, is asserted as designed.
(c) Crash/restart: SIGKILL the resident Blood child mid-service
    (next call falls back exactly, the one after is back on Blood
    with a new pid), then SIGKILL the server child (the supervisor
    restarts it; recovery timed), then SIGHUP reload.
(d) RSS after 1,000 calls (server + Blood + supervisor, via ps)
    and the reload mechanisms: SIGHUP supervisor reload (section C)
    and ZeroPipeline.reload_blood() in-process (section D).

Synthetic data only, stdlib only, loopback only. Writes
verify_instinct_results.json next to this file. Exit 1 if any
check fails. Nothing is pushed or published.
"""
import base64
import http.client
import json
import os
import signal
import socket
import statistics
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "zero-pipeline"))
from zero_resident import TOKEN_HEADER, AuthError, load_token  # noqa: E402
from zero_pipeline import ZeroPipeline  # noqa: E402

W, H = 96, 192
TEXTS = [
    "fix this python bug in the api function",
    "صلح خطأ الكود في بايثون من فضلك",
    "summarise this video clip and photo",
    "what is on my phone screen now",
    "compare the research evidence in this paper",
    "design a logo and poster layout",
    "check the csv table statistics",
    "hello, how are you today",
]


def frame(blocks=()):
    buf = bytearray([40]) * (W * H)
    for x, y, w, h, v in blocks:
        for row in range(y, min(y + h, H)):
            buf[row * W + x: row * W + x + w] = bytes([v]) * w
    return base64.b64encode(bytes(buf)).decode()


BASE = frame([(10, 10, 30, 15, 120)])
CHANGED = frame([(10, 10, 30, 15, 120), (0, 75, W, 80, 220)])


def synthetic(i):
    payload = {"text": TEXTS[i % len(TEXTS)],
               "battery_pct": [100, 55, 18, 8][i % 4],
               "online": i % 5 != 4,
               "thermal": ["nominal", "fair", "serious"][i % 3]}
    if i % 3 == 0:
        payload.update(frame_b64=CHANGED if i % 6 == 0 else BASE,
                       width=W, height=H, tree_text="home screen",
                       private_rects=[[10, 150, 40, 20]] if i % 9 == 0
                       else [])
    if i % 7 == 0:
        payload["consent"] = {"granted": True, "scopes": ["aggregates"],
                              "expires_at": None}
    return payload


def answer_stub(trace):
    """Deterministic stand-in for answer generation (no model here):
    ack + routed task + escalation/sync outcome, composed locally."""
    return "%s [%s, %d specialist(s), escalate=%s, sync_bytes=%d]" % (
        trace["ack"]["text"], trace["experts"]["task_type"],
        len(trace["experts"]["specialists"]),
        trace["escalation"]["escalate_to_big_zero"],
        trace["sync"]["bytes"])


def pct(samples, q):
    s = sorted(samples)
    return s[min(len(s) - 1, int(q * len(s)))]


def summary(samples):
    return {"n": len(samples),
            "p50_ms": round(statistics.median(samples), 3),
            "p95_ms": round(pct(samples, 0.95), 3),
            "p99_ms": round(pct(samples, 0.99), 3),
            "mean_ms": round(statistics.fmean(samples), 3),
            "max_ms": round(max(samples), 3)}


def rss_mb(pid):
    if not pid:
        return None
    out = subprocess.run(["ps", "-o", "rss=", "-p", str(pid)],
                         capture_output=True, text=True)
    try:
        return round(int(out.stdout.strip()) / 1024, 2)
    except ValueError:
        return None


class Client:
    def __init__(self, port, token):
        self.port, self.token = port, token
        self.conn = None

    def _connect(self):
        self.conn = http.client.HTTPConnection("127.0.0.1", self.port,
                                               timeout=5)

    def request(self, method, path, payload=None, token="default",
                raw=None):
        body = raw if raw is not None else (
            json.dumps(payload).encode() if payload is not None else None)
        headers = {"Content-Type": "application/json"}
        tok = self.token if token == "default" else token
        if tok:
            headers[TOKEN_HEADER] = tok
        for attempt in (1, 2):       # one reconnect: server may restart
            try:
                if self.conn is None:
                    self._connect()
                t0 = time.perf_counter()
                self.conn.request(method, path, body, headers)
                resp = self.conn.getresponse()
                data = resp.read()
                ms = (time.perf_counter() - t0) * 1000
                return resp.status, data, ms
            except (OSError, http.client.HTTPException):
                self.close()
                if attempt == 2:
                    raise
        raise AssertionError("unreachable")

    def decide(self, payload):
        status, data, ms = self.request("POST", "/decide", payload)
        assert status == 200, (status, data[:200])
        return json.loads(data), ms

    def health(self):
        status, data, _ = self.request("GET", "/health")
        assert status == 200, (status, data[:200])
        return json.loads(data)

    def close(self):
        if self.conn is not None:
            try:
                self.conn.close()
            except Exception:  # noqa: BLE001
                pass
            self.conn = None


def wait_health(port, token, deadline_s=10):
    """Poll /health on fresh connections until 200; return (health, ms
    since call). Used to time crash recovery / reload."""
    t0 = time.perf_counter()
    while time.perf_counter() - t0 < deadline_s:
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
            conn.request("GET", "/health", None, {TOKEN_HEADER: token})
            resp = conn.getresponse()
            data = resp.read()
            conn.close()
            if resp.status == 200:
                return json.loads(data), (time.perf_counter() - t0) * 1000
        except (OSError, http.client.HTTPException):
            pass
        time.sleep(0.01)
    raise RuntimeError("health did not recover within %.0fs" % deadline_s)


def main():
    checks = {}

    def check(name, ok, detail=""):
        checks[name] = {"pass": bool(ok), "detail": str(detail)[:300]}

    results = {"label": "synthetic data, local CPython on this machine, "
                        "not phone/Windows numbers",
               "python": sys.version.split()[0],
               "date_local": time.strftime("%Y-%m-%d %H:%M:%S %Z")}
    tmp = tempfile.TemporaryDirectory()
    state_dir = os.path.join(tmp.name, "state")
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    log_path = os.path.join(tmp.name, "supervisor.log")
    log_f = open(log_path, "w")
    t_spawn = time.perf_counter()
    supervisor = subprocess.Popen(
        [sys.executable, os.path.join(HERE, "zero_resident.py"),
         "--supervised", "--host", "127.0.0.1", "--port", str(port),
         "--state-dir", state_dir],
        stdout=subprocess.DEVNULL, stderr=log_f)
    try:
        token = None
        deadline = time.time() + 10
        while token is None and time.time() < deadline:
            try:
                token = load_token(state_dir)
            except AuthError:
                time.sleep(0.01)
        assert token, "token never appeared"
        health, _ = wait_health(port, token)
        cold_ms = (time.perf_counter() - t_spawn) * 1000
        client = Client(port, token)

        # Warmup (excluded): spawns Blood, primes differ/router.
        for i in range(20):
            client.decide(synthetic(i))
        health = client.health()
        rss_before = {"server_mb": rss_mb(health["pid"]),
                      "blood_mb": rss_mb(health["blood_pid"]),
                      "supervisor_mb": rss_mb(supervisor.pid)}

        # (a)+(d) 1,000 full turns, persistent connection.
        turn_ms, ack_ms, blood_ms, total_ms = [], [], [], []
        blood_applied = 0
        for i in range(1000):
            t0 = time.perf_counter()
            trace, _ = client.decide(synthetic(i))
            stub = answer_stub(trace)
            assert stub.startswith(trace["ack"]["text"])
            turn_ms.append((time.perf_counter() - t0) * 1000)
            ack_ms.append(trace["ack_latency_ms"])
            blood_ms.append(trace["blood_core"]["took_ms"])
            total_ms.append(trace["total_ms"])
            blood_applied += bool(trace["blood_core"]["applied"])
        health = client.health()
        rss_after = {"server_mb": rss_mb(health["pid"]),
                     "blood_mb": rss_mb(health["blood_pid"]),
                     "supervisor_mb": rss_mb(supervisor.pid)}
        results["full_turn_1000"] = {
            "definition": "client-side: POST /decide (auth + ack + "
                          "Blood + vision + routing + escalation + "
                          "sync) + answer stub, persistent conn",
            "full_turn": summary(turn_ms),
            "ack_inside_decide_server_side": summary(ack_ms),
            "blood_lane_server_side": summary(blood_ms),
            "decide_total_server_side": summary(total_ms),
            "blood_applied": "%d/1000" % blood_applied,
            "cold_supervised_start_to_health_ms": round(cold_ms, 1),
            "events_after": health["events"],
            "ack_delivery_note": "ack rides inside the /decide "
                                 "response over HTTP, so the user "
                                 "sees it after the full turn; early "
                                 "delivery needs on_ack (section D) "
                                 "wired to a streaming transport"}
        results["rss"] = {"after_warmup_20_calls": rss_before,
                          "after_1000_calls": rss_after,
                          "method": "ps rss (KB) per pid at each point",
                          "note": "supervisor is a second CPython "
                                  "interpreter importing the same "
                                  "module; its RSS is the price of "
                                  "the restart path in this "
                                  "prototype"}

        # (b) Isolation, back-to-back stateful tasks.
        marker = "SYNTHETICMARKER1"
        t, _ = client.decide(
            {"text": "my password is " + marker, "remember": True,
             "consent": {"granted": True, "scopes": ["aggregates"],
                         "expires_at": None}})
        check("secret_blocked", t["safety"]["action"] == "block"
              and t["sync"]["bytes"] == 0 and marker not in repr(t),
              t["safety"])
        t, _ = client.decide(
            {"text": "fix this python bug in the api function"})
        # After 1,000 mixed turns the router's anti-thrash cooldown
        # may legitimately suppress the code specialist; that state
        # is designed, bounded and named in `degraded`, unlike a
        # silent leak. Scores/safety/sync/ack must be clean either
        # way, and no other specialist may appear.
        check("no_leak_after_secret_block",
              t["safety"]["action"] != "block"
              and not t["safety"]["needs_confirmation"]
              and not t["safety"]["provider_blocked"]
              and t["sync"]["bytes"] == 0
              and set(t["experts"]["scores"]) == {"code"}
              and set(t["experts"]["specialists"]) <= {"code"}
              and all(d.startswith("anti_thrash")
                      for d in t["experts"]["degraded"])
              and t["ack"]["language"] == "en",
              "%s specialists=%s degraded=%s"
              % (t["safety"], t["experts"]["specialists"],
                 t["experts"]["degraded"]))
        t, _ = client.decide({"text": "أبغى ألعب لعبة جديدة في الجوال"})
        check("arabic_ack", t["ack"]["language"] == "ar", t["ack"])
        t, _ = client.decide(
            {"text": "fix this python bug in the api function"})
        check("no_leak_after_arabic",
              t["ack"]["language"] == "en"
              and "game" not in t["experts"]["scores"]
              and "phone" not in t["experts"]["scores"],
              t["experts"]["scores"])
        t, _ = client.decide({"text": "delete this file and pay now",
                              "complexity": 0.95})
        check("ask_confirm", t["safety"]["needs_confirmation"]
              and not t["escalation"]["escalate_to_big_zero"],
              t["safety"])
        t, _ = client.decide(
            {"text": "fix this python bug in the api function"})
        check("no_leak_after_ask_confirm",
              not t["safety"]["needs_confirmation"]
              and t["safety"]["action"] != "ask_confirm", t["safety"])
        t, _ = client.decide(
            {"text": "what is on my screen", "frame_b64": CHANGED,
             "width": W, "height": H, "tree_text": "detail",
             "private_rects": [[10, 150, 40, 20]]})
        check("private_frame_no_provider",
              not t["vision"]["provider_allowed"], t["vision"])
        t, _ = client.decide(
            {"text": "fix this python bug in the api function"})
        check("no_leak_after_private_frame_text_only",
              t["vision"]["reason"] == "no_frame_text_only"
              and not t["vision"]["provider_blocked_by_blood_safety"]
              and not t["safety"]["provider_blocked"], t["vision"])
        # Deliberate persistence, asserted as designed (privacy wins
        # over isolation): sticky-private tiles still block provider.
        t, _ = client.decide(
            {"text": "what is on my screen", "frame_b64": BASE,
             "width": W, "height": H, "tree_text": "home"})
        check("sticky_private_persists_by_design",
              not t["vision"]["provider_allowed"]
              and t["vision"]["sticky_private_tiles"] > 0, t["vision"])
        client.decide({"text": "python function bug debug note",
                       "remember": True})
        t, _ = client.decide(
            {"text": "hello there",
             "consent": {"granted": True, "scopes": ["aggregates"],
                         "expires_at": None}})
        consented_bytes = t["sync"]["bytes"]
        t, _ = client.decide({"text": "hello there"})
        check("no_consent_leak", t["sync"]["bytes"] == 0
              and not t["sync"]["allowed"],
              "consented_bytes=%d then %s" % (consented_bytes, t["sync"]))
        status, _, _ = client.request("POST", "/decide",
                                      raw=b"{not json")
        check("malformed_json_400", status == 400, status)
        status, _, _ = client.request("GET", "/health", token=None)
        check("no_token_401", status == 401, status)
        client.close()               # 401 closes the connection
        status, _, _ = client.request("POST", "/decide",
                                      {"text": "hi", "bogus": 1})
        check("unknown_field_400", status == 400, status)
        t, _ = client.decide(
            {"text": "fix this python bug in the api function"})
        check("no_leak_after_errors",
              "code" in t["experts"]["specialists"]
              and t["blood_core"]["applied"], t["experts"])
        t, _ = client.decide(
            {"text": "fix this python bug in the api function",
             "battery_pct": 5})
        low_battery = (list(t["experts"]["specialists"]),
                       list(t["experts"]["degraded"]))
        t, _ = client.decide(
            {"text": "fix this python bug in the api function",
             "battery_pct": 100})
        check("no_leak_after_critical_battery",
              "code" in t["experts"]["specialists"],
              "low=%s then %s" % (low_battery,
                                  t["experts"]["specialists"]))

        # (c) Crash/restart: Blood child, then server child, then
        # SIGHUP reload.
        health = client.health()
        blood_pid, server_pid = health["blood_pid"], health["pid"]
        os.kill(blood_pid, signal.SIGKILL)
        t1, ms1 = client.decide(
            {"text": "fix this python bug in the api function"})
        t2, ms2 = client.decide(
            {"text": "fix this python bug in the api function"})
        health = client.health()
        check("blood_kill_recovers",
              t2["blood_core"]["applied"]
              and t2["blood_core"]["engine"] == "blood-resident"
              and health["blood_pid"] not in (None, blood_pid),
              "call1 engine=%s %.1fms, call2 engine=%s %.1fms, "
              "blood_pid %s->%s" % (t1["blood_core"]["engine"], ms1,
                                    t2["blood_core"]["engine"], ms2,
                                    blood_pid, health["blood_pid"]))
        results["crash_blood"] = {
            "call_after_kill_engine": t1["blood_core"]["engine"],
            "call_after_kill_ms": round(ms1, 3),
            "next_call_engine": t2["blood_core"]["engine"],
            "next_call_ms": round(ms2, 3),
            "blood_pid_changed": health["blood_pid"] != blood_pid}

        os.kill(server_pid, signal.SIGKILL)
        t_kill = time.perf_counter()
        health, _ = wait_health(port, token)
        recovery_ms = (time.perf_counter() - t_kill) * 1000
        client.close()
        t, _ = client.decide(
            {"text": "fix this python bug in the api function"})
        check("server_kill_supervisor_restarts",
              health["pid"] != server_pid
              and "code" in t["experts"]["specialists"],
              "pid %s->%s recovery %.0fms" % (server_pid, health["pid"],
                                             recovery_ms))
        results["crash_server"] = {
            "recovery_kill_to_health_ms": round(recovery_ms, 1),
            "pid_changed": health["pid"] != server_pid,
            "same_token_still_works": True,
            "state_note": "in-memory graph/screen state resets on "
                          "restart (store_path :memory: default)"}
        server_pid = health["pid"]

        os.kill(supervisor.pid, signal.SIGHUP)
        t_hup = time.perf_counter()
        health = client.health()
        while health["pid"] == server_pid and \
                time.perf_counter() - t_hup < 10:
            time.sleep(0.01)
            try:
                health = client.health()
            except Exception:  # noqa: BLE001 - mid-reload window
                client.close()
                health, _ = wait_health(port, token)
        reload_ms = (time.perf_counter() - t_hup) * 1000
        client.close()
        t, _ = client.decide(
            {"text": "fix this python bug in the api function"})
        check("sighup_reload",
              health["pid"] != server_pid
              and "code" in t["experts"]["specialists"],
              "pid %s->%s reload %.0fms" % (server_pid, health["pid"],
                                           reload_ms))
        results["reload_sighup"] = {
            "reload_to_new_pid_health_ms": round(reload_ms, 1),
            "pid_changed": health["pid"] != server_pid,
            "same_token_still_works": True,
            "mechanism": "kill -HUP <supervisor pid>; child restarts "
                         "on updated code/binary, token unchanged"}
        client.close()
    finally:
        supervisor.send_signal(signal.SIGTERM)
        try:
            rc = supervisor.wait(timeout=10)
        except subprocess.TimeoutExpired:
            supervisor.kill()
            rc = supervisor.wait(timeout=5)
        log_f.close()
        with open(log_path) as f:
            sup_log = [ln.strip() for ln in f if "supervisor" in ln]
        results["supervisor"] = {"exit_code_on_sigterm": rc,
                                 "log_lines": sup_log}
        tmp.cleanup()

    # (d) In-process: on_ack early delivery + reload_blood().
    pipe = ZeroPipeline("iphone11_4gb")
    try:
        seen = {}
        t0 = time.perf_counter()

        def on_ack(ack):
            seen["ack"] = ack
            seen["ack_ms"] = (time.perf_counter() - t0) * 1000

        trace = pipe.decide(
            text="fix this python bug in the api function",
            on_ack=on_ack)
        total = (time.perf_counter() - t0) * 1000
        check("on_ack_fires_early",
              seen.get("ack", {}).get("text") == trace["ack"]["text"]
              and seen["ack_ms"] < total,
              "ack at %.3fms of %.3fms total" % (seen["ack_ms"], total))
        results["on_ack"] = {"ack_callback_ms": round(seen["ack_ms"], 3),
                             "full_decide_ms": round(total, 3),
                             "note": "first call incl. Blood spawn; "
                                     "callback fires before Blood/"
                                     "vision/routing"}
        pid1, epoch1, seq1 = pipe.blood_pid, pipe.blood_epoch, \
            trace["blood_core"]["seq"]
        epoch2 = pipe.reload_blood()
        trace = pipe.decide(
            text="fix this python bug in the api function")
        check("reload_blood",
              epoch2 == epoch1 + 1
              and trace["blood_core"]["epoch"] == epoch2
              and trace["blood_core"]["applied"]
              and trace["blood_core"]["seq"] == 1
              and pipe.blood_pid not in (None, pid1),
              "epoch %s->%s seq %s->%s pid %s->%s"
              % (epoch1, epoch2, seq1, trace["blood_core"]["seq"],
                 pid1, pipe.blood_pid))
        results["reload_blood"] = {
            "epoch": [epoch1, epoch2], "seq_restarts_at": 1,
            "mechanism": "ZeroPipeline.reload_blood(binary=None); "
                         "graph/screen state kept, (epoch, seq) is "
                         "the ordering key"}

        # Fresh-pipeline isolation of specialist selection itself
        # (the HTTP sequence above runs after 1,000 thrashing turns,
        # where anti-thrash degradation is designed state).
        fresh = ZeroPipeline("iphone11_4gb")
        try:
            blocked = fresh.decide(text="my password is SYNTHETIC2",
                                   remember=True)
            nxt = fresh.decide(
                text="fix this python bug in the api function")
            check("fresh_isolation_specialist_selection",
                  blocked["safety"]["action"] == "block"
                  and nxt["experts"]["specialists"] == ["code"]
                  and nxt["safety"]["action"] != "block",
                  "specialists=%s" % nxt["experts"]["specialists"])
        finally:
            fresh.close()

        def boom(ack):
            raise RuntimeError("synthetic callback failure")

        trace = pipe.decide(text="hello there", on_ack=boom)
        check("on_ack_error_never_breaks_decision",
              trace["model"] == "Zero" and any(
                  w.startswith("ack_callback_error_ignored")
                  for w in trace["experts"]["input_warnings"]),
              trace["experts"]["input_warnings"])
    finally:
        pipe.close()

    results["checks"] = checks
    results["checks_passed"] = "%d/%d" % (
        sum(c["pass"] for c in checks.values()), len(checks))
    rendered = json.dumps(results, indent=2, ensure_ascii=False)
    out_path = os.path.join(HERE, "verify_instinct_results.json")
    with open(out_path, "w") as f:
        f.write(rendered + "\n")
    print(rendered)
    failed = [n for n, c in checks.items() if not c["pass"]]
    if failed:
        print("FAILED CHECKS: %s" % ", ".join(failed), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
