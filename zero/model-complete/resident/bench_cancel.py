#!/usr/bin/env python3
"""Cancellation gap: stale /decide-stream clients disconnect while
queued behind the single pipeline worker; how long does the next LIVE
client wait for its instant ack? Synthetic frame payloads, loopback,
local CPython -- not phone numbers. Run before/after the fix:
python3 bench_cancel.py [--trials 15] [--stale 24]"""
import argparse
import base64
import http.client
import json
import os
import socket
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from zero_resident import TOKEN_HEADER, load_token, make_server  # noqa: E402

W, H = 192, 384
FRAME = base64.b64encode(bytes([40]) * (W * H)).decode()


def body_bytes():
    return json.dumps({"text": "check the screen and fix this bug",
                       "frame_b64": FRAME, "width": W,
                       "height": H}).encode()


def raw_request(port, token, body):
    s = socket.create_connection(("127.0.0.1", port), timeout=10)
    s.sendall(b"POST /decide-stream HTTP/1.1\r\nHost: 127.0.0.1\r\n"
               b"Content-Type: application/json\r\n"
               + TOKEN_HEADER.encode() + b": " + token.encode() + b"\r\n"
               b"Content-Length: " + str(len(body)).encode()
               + b"\r\n\r\n" + body)
    return s


def health(port, token):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    conn.request("GET", "/health", headers={TOKEN_HEADER: token})
    out = json.loads(conn.getresponse().read())
    conn.close()
    return out


def trial(port, token, stale):
    body = body_bytes()
    before = health(port, token)
    socks = [raw_request(port, token, body) for _ in range(stale)]
    time.sleep(0.01)          # let handlers read bodies + queue up
    for s in socks:           # every stale client goes away mid-stream
        s.close()
    t0 = time.perf_counter()
    live = raw_request(port, token, body)
    buf = b""
    ack_ms = None
    while b'"type": "ack"' not in buf and b'"type":"ack"' not in buf:
        chunk = live.recv(65536)
        if not chunk:
            break
        buf += chunk
        if ack_ms is None and b"ack" in buf:
            ack_ms = (time.perf_counter() - t0) * 1000
    while b'"trace"' not in buf:
        chunk = live.recv(65536)
        if not chunk:
            break
        buf += chunk
    full_ms = (time.perf_counter() - t0) * 1000
    live.close()
    time.sleep(0.05)          # let worker drain / handlers notice
    after = health(port, token)
    return {"live_ack_ms": round(ack_ms, 3) if ack_ms else None,
            "live_full_ms": round(full_ms, 3),
            "events_delta": after["events"] - before["events"],
            "skipped_cancelled_delta":
                after.get("skipped_cancelled", 0)
                - before.get("skipped_cancelled", 0)}


def stats(vals):
    s = sorted(vals)
    return {"n": len(s), "p50": s[len(s) // 2],
            "min": s[0], "max": s[-1]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--trials", type=int, default=15)
    ap.add_argument("--stale", type=int, default=24)
    ap.add_argument("--out", default=None)
    args = ap.parse_args()
    tmp = tempfile.TemporaryDirectory()
    state_dir = os.path.join(tmp.name, "state")
    server = make_server("127.0.0.1", 0, log=lambda line: None,
                         state_dir=state_dir)
    token = load_token(state_dir)
    port = server.server_address[1]
    threading.Thread(target=lambda: server.serve_forever(0.02),
                     daemon=True).start()
    try:
        trial(port, token, 2)              # warm-up, discarded
        rows = [trial(port, token, args.stale)
                for _ in range(args.trials)]
    finally:
        server.shutdown()
        server.server_close()
        server.worker.close()
    result = {
        "label": "synthetic: %d stale stream clients disconnect while "
                 "queued, then 1 live client; loopback CPython, not "
                 "phone numbers" % args.stale,
        "stale_per_trial": args.stale,
        "live_ack_ms": stats([r["live_ack_ms"] for r in rows]),
        "live_full_ms": stats([r["live_full_ms"] for r in rows]),
        "events_delta_per_trial": [r["events_delta"] for r in rows],
        "skipped_cancelled_per_trial":
            [r["skipped_cancelled_delta"] for r in rows],
    }
    print(json.dumps(result, indent=2))
    if args.out:
        with open(args.out, "w") as f:
            json.dump(result, f, indent=2)
            f.write("\n")


if __name__ == "__main__":
    main()
