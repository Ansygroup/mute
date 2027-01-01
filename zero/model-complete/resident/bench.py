#!/usr/bin/env python3
"""Honest local benchmark: resident service vs spawn-per-request.

Synthetic requests only. Numbers are local CPython on this machine,
NOT phone numbers. Measures:
  * cold start: process spawn -> first /health 200 (5 runs)
  * resident per-request latency, persistent connection (300 req)
  * resident per-request latency, new connection each time (100 req)
  * spawn-per-request baseline latency (60 fresh interpreters)
  * peak RSS of the resident server child (getrusage RUSAGE_CHILDREN
    after it exits, read before any baseline child is spawned)
Writes bench_results.json next to this file.
"""
import base64
import http.client
import json
import os
import resource
import signal
import statistics
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from zero_resident import TOKEN_HEADER, load_token  # noqa: E402
W, H = 96, 192


def frame(blocks=()):
    buf = bytearray([40]) * (W * H)
    for x, y, w, h, v in blocks:
        for row in range(y, min(y + h, H)):
            buf[row * W + x: row * W + x + w] = bytes([v]) * w
    return base64.b64encode(bytes(buf)).decode()


BASE = frame([(10, 10, 30, 15, 120)])
CHANGED = frame([(10, 10, 30, 15, 120), (0, 75, W, 80, 220)])
PRIVATE = [[10, 150, 40, 20]]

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


def synthetic(i):
    """Deterministic mixed synthetic request i."""
    payload = {"text": TEXTS[i % len(TEXTS)],
               "battery_pct": [100, 55, 18, 8][i % 4],
               "online": i % 5 != 4,
               "thermal": ["nominal", "fair", "serious"][i % 3]}
    if i % 3 == 0:                      # a third carry a screen frame
        payload.update(frame_b64=CHANGED if i % 6 == 0 else BASE,
                       width=W, height=H, tree_text="home screen",
                       private_rects=PRIVATE if i % 9 == 0 else [])
    if i % 7 == 0:
        payload["consent"] = {"granted": True, "scopes": ["aggregates"],
                              "expires_at": None}
    return payload


def pct(samples, q):
    s = sorted(samples)
    return s[min(len(s) - 1, int(q * len(s)))]


def summary(samples):
    return {"n": len(samples),
            "p50_ms": round(statistics.median(samples), 3),
            "p95_ms": round(pct(samples, 0.95), 3),
            "mean_ms": round(statistics.fmean(samples), 3),
            "min_ms": round(min(samples), 3),
            "max_ms": round(max(samples), 3)}


def start_server(state_dir):
    """Spawn server on an ephemeral port; return (proc, port, cold_ms,
    token). First spawn generates the per-install token in state_dir
    (included in that one cold sample); later spawns reuse it. The
    token value is used for the auth header only, never recorded."""
    t0 = time.perf_counter()
    proc = subprocess.Popen(
        [sys.executable, os.path.join(HERE, "zero_resident.py"),
         "--host", "127.0.0.1", "--port", "0",
         "--state-dir", state_dir],
        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    line = proc.stderr.readline()
    port = int(line.split("listening on ", 1)[1].split()[0]
               .rsplit(":", 1)[1])
    token = load_token(state_dir)
    deadline = t0 + 10
    while time.perf_counter() < deadline:
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
            conn.request("GET", "/health", None, {TOKEN_HEADER: token})
            resp = conn.getresponse()
            resp.read()
            conn.close()
            if resp.status == 200:
                return proc, port, (time.perf_counter() - t0) * 1000, token
        except OSError:
            time.sleep(0.002)
    proc.kill()
    raise RuntimeError("server did not become healthy")


def post(conn, payload, token):
    body = json.dumps(payload).encode()
    t0 = time.perf_counter()
    conn.request("POST", "/decide", body,
                 {"Content-Type": "application/json",
                  TOKEN_HEADER: token})
    resp = conn.getresponse()
    data = resp.read()
    elapsed = (time.perf_counter() - t0) * 1000
    assert resp.status == 200, (resp.status, data[:200])
    return elapsed, json.loads(data)


def main():
    results = {"label": "synthetic requests, local CPython on this "
                        "machine, not phone numbers",
               "python": sys.version.split()[0]}
    tmp = tempfile.TemporaryDirectory()
    state_dir = os.path.join(tmp.name, "state")

    # Cold start x5; keep the last server for the latency runs.
    cold = []
    proc = port = token = None
    for i in range(5):
        proc, port, ms, token = start_server(state_dir)
        cold.append(ms)
        if i < 4:
            proc.send_signal(signal.SIGTERM)
            proc.wait(timeout=5)
    results["cold_start_spawn_to_health"] = summary(cold)

    # Resident, persistent connection, 300 requests.
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    samples, ack_samples = [], []
    for i in range(300):
        ms, trace = post(conn, synthetic(i), token)
        samples.append(ms)
        ack_samples.append(trace["ack_latency_ms"])
    conn.close()
    results["resident_persistent_conn"] = summary(samples)
    results["resident_ack_inside_decide"] = summary(ack_samples)

    # Resident, new connection per request, 100 requests.
    samples = []
    for i in range(100):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        ms, _ = post(conn, synthetic(i), token)
        conn.close()
        samples.append(ms)
    results["resident_new_conn_each"] = summary(samples)

    # Graceful shutdown timing + peak RSS of server children so far
    # (cold-start spawns are the same program; read BEFORE baseline).
    t0 = time.perf_counter()
    proc.send_signal(signal.SIGTERM)
    rc = proc.wait(timeout=5)
    results["graceful_shutdown"] = {
        "exit_code": rc,
        "ms": round((time.perf_counter() - t0) * 1000, 3)}
    ru = resource.getrusage(resource.RUSAGE_CHILDREN)
    results["resident_peak_rss_mb"] = round(ru.ru_maxrss / 1024, 2)
    results["rss_note"] = ("ru_maxrss of waited server children "
                           "(same program, incl. cold-start spawns)")

    # Spawn-per-request baseline: fresh interpreter + pipeline, 60x.
    samples = []
    for i in range(60):
        body = json.dumps(synthetic(i)).encode()
        t0 = time.perf_counter()
        out = subprocess.run(
            [sys.executable, os.path.join(HERE, "spawn_once.py")],
            input=body, capture_output=True, timeout=30)
        samples.append((time.perf_counter() - t0) * 1000)
        assert out.returncode == 0, out.stderr[:300]
    results["spawn_per_request_baseline"] = summary(samples)

    base = results["spawn_per_request_baseline"]["p50_ms"]
    res = results["resident_persistent_conn"]["p50_ms"]
    results["p50_speedup_vs_spawn"] = round(base / res, 1) if res else None
    results["auth"] = {
        "header": TOKEN_HEADER,
        "required_on_every_request": True,
        "token_file_mode": "0600",
        "state_dir_mode": "0700",
        "token_length_chars": len(token),
        "note": "per-request token-file revalidation included in "
                "resident latencies; token value never recorded"}
    rendered = json.dumps(results, indent=2, ensure_ascii=False)
    assert token not in rendered
    tmp.cleanup()

    out_path = os.path.join(HERE, "bench_results.json")
    with open(out_path, "w") as f:
        f.write(rendered + "\n")
    print(rendered)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
