#!/usr/bin/env python3
"""Provider-wiring smoke: localhost mock only, declared fake key.

Proves through the real trial HTTP surface:
1. Default (no opt-in): even with a fake key + model + loopback endpoint
   in the environment, hard-public falls back locally, mock sees 0 calls.
2. Opt-in (MUTE_TRIAL_PROVIDER=1): one hard-public request reaches the
   mock provider (lane=provider), with the configured model name.
3. Private / unknown-hard / simple requests add 0 mock calls.
No real provider network, key, account, or money is involved.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CALLS: list[dict] = []


class MockProvider(BaseHTTPRequestHandler):
    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("content-length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        CALLS.append(
            {
                "path": self.path,
                "model": body.get("model"),
                "auth_present": bool(self.headers.get("authorization")),
            }
        )
        payload = json.dumps(
            {
                "model": "mock-model-actual",
                "choices": [
                    {"message": {"role": "assistant", "content": "mock provider answer"}}
                ],
                "usage": {"prompt_tokens": 11, "completion_tokens": 7, "total_tokens": 18},
            }
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *args: object) -> None:
        pass


def post(port: int, text: str) -> dict:
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/message",
        data=json.dumps({"text": text}, ensure_ascii=False).encode("utf-8"),
        headers={"content-type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def run_trial(port: int, env_extra: dict) -> subprocess.Popen:
    env = os.environ.copy()
    env.update(env_extra)
    proc = subprocess.Popen(
        [sys.executable, str(ROOT / "trial.py"), "--port", str(port)],
        cwd=ROOT,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
    )
    deadline = time.time() + 10
    while True:
        if proc.poll() is not None:
            raise RuntimeError(f"trial exited early:\n{proc.stdout.read() if proc.stdout else ''}")
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}", timeout=1) as resp:
                resp.read()
            return proc
        except Exception:
            if time.time() >= deadline:
                proc.terminate()
                raise
            time.sleep(0.1)


def stop(proc: subprocess.Popen) -> None:
    proc.terminate()
    try:
        proc.wait(timeout=3)
    except subprocess.TimeoutExpired:
        proc.kill()


def main() -> int:
    mock = ThreadingHTTPServer(("127.0.0.1", 0), MockProvider)
    mock_port = mock.server_address[1]
    threading.Thread(target=mock.serve_forever, daemon=True).start()
    fake_env = {
        # Declared fake key for the localhost mock only.
        "MUTE_GROQ_API_KEY": "test-key-not-real",
        "MUTE_GROQ_MODEL": "mock-model-configured",
        "MUTE_GROQ_ENDPOINT": f"http://127.0.0.1:{mock_port}/v1/chat/completions",
    }
    evidence: dict = {"mock": f"127.0.0.1:{mock_port}", "fake_key_declared": True}
    try:
        # 1. Default: no opt-in -> local fallback, zero mock calls.
        proc = run_trial(18766, fake_env)
        try:
            r = post(18766, "public: design a plan for a public library")
            evidence["default_hard_public"] = r
            assert r["lane"] == "local-fallback", r
            assert len(CALLS) == 0, CALLS
        finally:
            stop(proc)

        # 2. Opt-in: hard-public reaches mock provider exactly once.
        proc = run_trial(18767, {**fake_env, "MUTE_TRIAL_PROVIDER": "1"})
        try:
            r = post(18767, "public: design a plan for a public library")
            evidence["optin_hard_public"] = r
            assert r["lane"] == "provider", r
            assert "mock provider answer" in r["text"], r
            assert len(CALLS) == 1, CALLS
            assert CALLS[0]["model"] == "mock-model-configured", CALLS
            assert CALLS[0]["auth_present"] is True, CALLS

            # 3. Private / unknown-hard / simple never leave the device.
            for name, text in [
                ("private", "public: design a plan, my password is hunter2"),
                ("unknown_hard", "design a plan for my shop"),
                ("simple", "what is Mute"),
            ]:
                r = post(18767, text)
                evidence[f"optin_{name}"] = r
                assert r["lane"] != "provider", (name, r)
            assert len(CALLS) == 1, f"non-public work reached provider: {CALLS}"
        finally:
            stop(proc)
    finally:
        mock.shutdown()
    evidence["mock_calls"] = CALLS
    (ROOT / "evidence-provider.json").write_text(
        json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps(evidence, ensure_ascii=False, indent=2))
    print("PROVIDER_SMOKE_OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
