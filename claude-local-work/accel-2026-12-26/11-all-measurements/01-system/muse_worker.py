#!/usr/bin/env python3
"""Original Muse-proxy worker: 12 slices, small brief per slice, synthetic records.
Modes: ping | task N | echo-server PORTFILE | echo-client PORT SIZE COUNT"""
import hashlib, json, socket, sys, time

BRIEF = ("slice-card: goal=classify+hash synthetic records; rules=evidence-hash,"
         "no-spend,no-publish; output=digest+counts only; verify=independently. ")  # ~150B
SLICES = 12

def records(n, seed=20261226):
    x = seed
    for i in range(n):
        x = (1103515245 * x + 12345) % (2**31)
        yield i, x % 1000, (x >> 7) % 97

def task(n):
    per = (n + SLICES - 1) // SLICES
    ctx = 0; dig = hashlib.sha256(); eligible = gated = defects = 0
    recs = list(records(n))
    for s in range(SLICES):
        chunk = recs[s*per:(s+1)*per]
        card = BRIEF + f"slice={s}/{SLICES} range={s*per}-{s*per+len(chunk)}"
        ctx += len(card.encode())
        for i, a, b in chunk:
            if a % 13 == 0: defects += 1
            if b % 17 == 0: gated += 1
            elif a % 13 != 0: eligible += 1
            dig.update(f"{i}:{a}:{b};".encode())
    print(json.dumps({"path": "muse-proxy", "n": n, "slices": SLICES,
                      "context_bytes": ctx, "eligible": eligible, "gated": gated,
                      "defects": defects, "digest": dig.hexdigest()}))

def echo_server(portfile):
    srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", 0)); srv.listen(1)
    open(portfile, "w").write(str(srv.getsockname()[1]))
    conn, _ = srv.accept(); conn.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    while True:
        data = conn.recv(262144)
        if not data: break
        conn.sendall(data)
    conn.close(); srv.close()

def echo_client(port, size, count):
    payload = b"x" * size
    s = socket.create_connection(("127.0.0.1", port)); s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    rtts = []
    t0 = time.perf_counter()
    for _ in range(count):
        a = time.perf_counter(); s.sendall(payload)
        got = 0
        while got < size:
            chunk = s.recv(min(262144, size - got))
            if not chunk: raise RuntimeError("closed")
            got += len(chunk)
        rtts.append((time.perf_counter() - a) * 1000)
    total = time.perf_counter() - t0
    s.close()
    rtts.sort()
    print(json.dumps({"size": size, "count": count, "total_s": total,
                      "mb_per_s": size * count * 2 / total / 1e6,
                      "rtt_ms_median": rtts[len(rtts)//2],
                      "rtt_ms_p95": rtts[min(len(rtts)-1, int(len(rtts)*0.95))]}))

if __name__ == "__main__":
    m = sys.argv[1]
    if m == "ping": print("ready")
    elif m == "task": task(int(sys.argv[2]))
    elif m == "echo-server": echo_server(sys.argv[2])
    elif m == "echo-client": echo_client(int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]))
