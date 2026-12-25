"""Python/OpenSSL equivalent of `mute-core bench-hash` (same framing)."""
import hashlib
import struct
import sys
import time

path, record, rounds = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
data = open(path, "rb").read()
start = time.perf_counter()
prev = bytes(32)
seq = 0
for _ in range(rounds):
    for off in range(0, len(data), record):
        chunk = data[off : off + record]
        prev = hashlib.sha256(prev + struct.pack("<QI", seq, len(chunk)) + chunk).digest()
        seq += 1
print(f"ms={round((time.perf_counter() - start) * 1000)} head={prev.hex()}")
