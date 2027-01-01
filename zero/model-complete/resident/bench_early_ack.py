#!/usr/bin/env python3
"""Before/after: when does the user SEE Zero's instant ack?

Before = POST /decide (ack rides inside the full trace response, so
ack arrival == full response). After = POST /decide-stream (ack line
flushed first, trace line after). Same synthetic payloads, interleaved
A/B on one persistent loopback connection, so machine load hits both
arms alike. Synthetic data, local CPython -- not phone numbers.
Run: python3 bench_early_ack.py [--n 300] [--out bench_early_ack_results.json]
"""
import argparse
import base64
import http.client
import json
import os
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from zero_resident import TOKEN_HEADER, load_token, make_server  # noqa: E402

W, H = 192, 384


def payload(i):
    frame = base64.b64encode(bytes([40 + i % 3]) * (W * H)).decode()
    text = ("أبغى أشوف إشعارات الجوال وبطارية الهاتف" if i % 2
            else "fix this python bug and check the screen")
    return {"text": text, "frame_b64": frame, "width": W, "height": H}


def pct(sorted_ms, q):
    return sorted_ms[min(len(sorted_ms) - 1, int(q * len(sorted_ms)))]


def stats(ms):
    s = sorted(ms)
    return {"n": len(s), "p50_ms": round(pct(s, 0.50), 3),
            "p95_ms": round(pct(s, 0.95), 3),
            "mean_ms": round(sum(s) / len(s), 3)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=300)
    ap.add_argument("--out", default=None)
    args = ap.parse_args()

    tmp = tempfile.TemporaryDirectory()
    state_dir = os.path.join(tmp.name, "state")
    server = make_server("127.0.0.1", 0, log=lambda line: None,
                         state_dir=state_dir)
    token = load_token(state_dir)          # value never recorded
    port = server.server_address[1]
    threading.Thread(target=lambda: server.serve_forever(0.02),
                     daemon=True).start()
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    headers = {"Content-Type": "application/json", TOKEN_HEADER: token}

    def call_decide(p):
        t0 = time.perf_counter()
        conn.request("POST", "/decide", json.dumps(p).encode(), headers)
        resp = conn.getresponse()
        body = resp.read()
        assert resp.status == 200
        trace = json.loads(body)
        assert trace["model"] == "Zero"
        full = (time.perf_counter() - t0) * 1000
        return full, full       # ack only arrives with the full trace

    def call_stream(p):
        t0 = time.perf_counter()
        conn.request("POST", "/decide-stream", json.dumps(p).encode(),
                     headers)
        resp = conn.getresponse()
        first = resp.readline()
        ack_ms = (time.perf_counter() - t0) * 1000
        assert resp.status == 200
        assert json.loads(first)["type"] == "ack"
        rest = resp.read()
        assert json.loads(rest)["type"] == "trace"
        return ack_ms, (time.perf_counter() - t0) * 1000

    scenarios = {
        "text_plus_frame_192x384": [payload(i) for i in range(args.n)],
        "text_only": [{"text": ("أبغى أشوف إشعارات الجوال" if i % 2
                                else "fix this python bug")}
                      for i in range(args.n)],
    }
    result = {
        "label": "synthetic payloads, interleaved A/B, one persistent "
                 "loopback connection, local CPython on this machine "
                 "-- not phone/Windows numbers; client JSON "
                 "serialisation included in both arms",
        "python": sys.version.split()[0],
        "scenarios": {},
    }
    for name, payloads in scenarios.items():
        for p in payloads[:20]:            # warmup, uncounted
            call_decide(p)
            call_stream(p)
        before_ack, before_full, after_ack, after_full = [], [], [], []
        for p in payloads:                 # interleaved A/B
            ack, full = call_decide(p)
            before_ack.append(ack)
            before_full.append(full)
            ack, full = call_stream(p)
            after_ack.append(ack)
            after_full.append(full)
        entry = {
            "before_decide_ack_arrival": stats(before_ack),
            "before_decide_full": stats(before_full),
            "after_stream_ack_arrival": stats(after_ack),
            "after_stream_full": stats(after_full),
        }
        entry["ack_p50_speedup"] = round(
            entry["before_decide_ack_arrival"]["p50_ms"]
            / max(entry["after_stream_ack_arrival"]["p50_ms"], 0.001), 2)
        result["scenarios"][name] = entry
    conn.close()
    server.shutdown()
    server.server_close()
    server.worker.close()
    tmp.cleanup()
    text = json.dumps(result, ensure_ascii=False, indent=2)
    assert token not in text
    print(text)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(text + "\n")


if __name__ == "__main__":
    main()
