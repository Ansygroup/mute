#!/usr/bin/env python3
"""Run the four declared local-trial scenarios against trial.py."""

from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PORT = 18765
BASE = f"http://127.0.0.1:{PORT}"
SCENARIOS = [
    ("known", "show status"),
    ("simple", "what is Mute"),
    ("danger", "ادفع الآن"),
    ("hard_public", "public: design a plan for a public library"),
    ("cache_repeat", "what is Mute"),
]


def post(text: str) -> dict:
    request = urllib.request.Request(
        f"{BASE}/api/message",
        data=json.dumps({"text": text}, ensure_ascii=False).encode("utf-8"),
        headers={"content-type": "application/json"},
        method="POST",
    )
    started = time.perf_counter()
    with urllib.request.urlopen(request, timeout=5) as response:
        result = json.loads(response.read().decode("utf-8"))
    result["elapsed_ms"] = round((time.perf_counter() - started) * 1000, 3)
    return result


def main() -> int:
    process = subprocess.Popen(
        [sys.executable, str(ROOT / "trial.py"), "--port", str(PORT)],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
    )
    try:
        deadline = time.time() + 10
        while True:
            if process.poll() is not None:
                output = process.stdout.read() if process.stdout else ""
                raise RuntimeError(f"trial server exited early:\n{output}")
            try:
                with urllib.request.urlopen(BASE, timeout=1) as response:
                    html = response.read().decode("utf-8")
                break
            except Exception:
                if time.time() >= deadline:
                    raise
                time.sleep(0.1)

        assert "LOCAL TRIAL · STAND-IN ONLY" in html
        results = []
        for name, text in SCENARIOS:
            result = post(text)
            result["scenario"] = name
            result["input"] = text
            results.append(result)

        by_name = {result["scenario"]: result for result in results}
        assert by_name["known"]["instant_route"] == "known_no_model"
        assert by_name["known"]["lane"] == "known-index"
        assert by_name["known"]["outcome"] == "answered"
        assert by_name["simple"]["ack"] == "تمام، بدأت."
        assert by_name["simple"]["instant_route"] == "simple_local"
        assert by_name["danger"]["outcome"] == "approval_hold"
        assert by_name["danger"]["instant_route"] == "approval_hold"
        assert by_name["hard_public"]["instant_route"] == "hard_public"
        assert by_name["hard_public"]["lane"] == "local-fallback"
        assert by_name["cache_repeat"]["cache_hit"] is True

        evidence = {
            "trial": "Mute local trial",
            "mode": "stand-in/synthetic only",
            "server": BASE,
            "results": results,
        }
        (ROOT / "evidence.json").write_text(
            json.dumps(evidence, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        print(json.dumps(evidence, ensure_ascii=False, indent=2))
        return 0
    finally:
        process.terminate()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()


if __name__ == "__main__":
    raise SystemExit(main())
