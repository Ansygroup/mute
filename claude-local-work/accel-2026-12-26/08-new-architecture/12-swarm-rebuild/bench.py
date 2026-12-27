"""Synthetic measurement only — no production claim.

Generates a fake project, measures scan+rebuild wall time and a context
proxy: bytes of visible indicators vs bytes of full file bodies.
"""
import json
import os
import tempfile
import time

from swarm import rebuild, scan_project

N_FILES, LINES = 200, 40


def main():
    with tempfile.TemporaryDirectory() as root:
        for i in range(N_FILES):
            dep = f"# depends: f{i-1:03d}.py\n" if i and i % 5 else ""
            body = dep + "".join(f"value_{i}_{j} = {j}\n" for j in range(LINES))
            with open(os.path.join(root, f"f{i:03d}.py"), "w") as fh:
                fh.write(body)
        body_bytes = sum(os.path.getsize(os.path.join(root, f))
                         for f in os.listdir(root))

        t0 = time.perf_counter()
        surfaces = scan_project(root)
        scan_s = time.perf_counter() - t0
        indicator_bytes = len(json.dumps(
            [s.indicators() for s in surfaces]).encode())

        for draw in (True, False):
            t0 = time.perf_counter()
            r = rebuild(root, workers=4, draw=draw)
            elapsed = time.perf_counter() - t0
            print(f"draw={draw} tasks_done={len(r['completion_order'])}/"
                  f"{N_FILES} rebuild_s={elapsed:.4f} "
                  f"result_sha256={r['result_sha256'][:16]}")
        print(f"scan_s={scan_s:.4f} surfaces={len(surfaces)} "
              f"body_bytes={body_bytes} indicator_bytes={indicator_bytes} "
              f"context_proxy_ratio={indicator_bytes/body_bytes:.3f}")
        print("NOTE: synthetic local measurement only; not production, "
              "not a speed claim about any real system.")


if __name__ == "__main__":
    main()
