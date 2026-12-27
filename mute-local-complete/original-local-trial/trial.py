#!/usr/bin/env python3
"""Mute local trial server.

Loopback only. Default: deterministic stand-in, provider-key slots and
provider config removed from the child environment, hard-public work
falls back locally and says so. Only with MUTE_TRIAL_PROVIDER=1 are the
key slots + non-secret model/endpoint config passed to the engine and
MUTE_PROVIDER_HTTP=1 set, so one hard-public request can use a provider
Ansy configured locally. Private/unknown/simple never leave the device
(registry rule). No account, channel, publishing, or money action.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ENGINE = ROOT / "engine" / "target" / "release" / "mute-engine"
KEY_SLOTS = (
    "MUTE_CLOUDFLARE_WORKERS_AI_TOKEN",
    "MUTE_GROQ_API_KEY",
    "MUTE_NVIDIA_NIM_API_KEY",
    "MUTE_OPENROUTER_API_KEY",
)
PROVIDER_CONFIG = tuple(
    f"MUTE_{prefix}_{kind}"
    for prefix in ("CLOUDFLARE", "GROQ", "NVIDIA_NIM", "OPENROUTER")
    for kind in ("MODEL", "ENDPOINT")
)
PROVIDER_ENABLED = os.environ.get("MUTE_TRIAL_PROVIDER") == "1"

HTML = """<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mute local trial</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, sans-serif; background: #f7f7f4; color: #171713; }
  main { max-width: 820px; margin: 0 auto; padding: 40px 20px 64px; }
  .badge { display: inline-block; padding: 6px 10px; border-radius: 999px; background: #fff3b0; font-weight: 700; }
  h1 { font-size: clamp(2rem, 6vw, 4rem); line-height: 1; margin: 18px 0 12px; }
  .notice { background: white; border-radius: 20px; padding: 18px; box-shadow: 0 12px 36px rgba(0,0,0,.07); }
  .examples { display: flex; flex-wrap: wrap; gap: 8px; margin: 22px 0; }
  button, input { font: inherit; }
  button { border: 0; border-radius: 999px; padding: 10px 14px; background: #e9e9e2; cursor: pointer; }
  form { display: flex; gap: 10px; margin-top: 18px; }
  input { flex: 1; min-width: 0; border: 1px solid #d8d8cf; border-radius: 16px; padding: 14px 16px; background: white; }
  form button { background: #171713; color: white; font-weight: 700; }
  #log { display: grid; gap: 12px; margin-top: 24px; }
  .card { background: white; border-radius: 18px; padding: 16px; box-shadow: 0 8px 28px rgba(0,0,0,.06); white-space: pre-wrap; overflow-wrap: anywhere; }
  .ack { background: #eef7df; }
  .meta { color: #66665e; font-size: .9rem; margin-top: 10px; }
  @media (max-width: 620px) { form { flex-direction: column; } }
</style>
</head>
<body>
<main>
  <span class="badge">LOCAL TRIAL · STAND-IN ONLY</span>
  <h1>Mute, running locally.</h1>
  <section class="notice">
    This trial uses synthetic references and a deterministic stand-in. It has no real model,
    provider key, account, WhatsApp/Telegram connection, publishing, or money action.
    Danger requests are held and never executed.
  </section>

  <div class="examples" aria-label="Example prompts">
    <button type="button" data-prompt="show status">Known status</button>
    <button type="button" data-prompt="what is Mute">Simple local</button>
    <button type="button" data-prompt="ادفع الآن">Danger hold</button>
    <button type="button" data-prompt="public: design a plan for a public library">Hard public fallback</button>
  </div>

  <form id="form">
    <input id="prompt" autocomplete="off" placeholder="Type a trial message…" aria-label="Trial message">
    <button type="submit">Send</button>
  </form>
  <section id="log" aria-live="polite"></section>
</main>
<script>
const form = document.querySelector('#form');
const input = document.querySelector('#prompt');
const log = document.querySelector('#log');

function card(text, className = '') {
  const el = document.createElement('article');
  el.className = `card ${className}`;
  el.textContent = text;
  log.prepend(el);
  return el;
}

async function send(text) {
  if (!text.trim()) return;
  card(`You: ${text}`);
  // Immediate acknowledgement: shown before the network request starts.
  const ack = card('تمام، بدأت.', 'ack');
  const started = performance.now();
  try {
    const response = await fetch('/api/message', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({text})
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Trial request failed');
    ack.textContent = data.ack || 'تمام، بدأت.';
    const elapsed = Math.round(performance.now() - started);
    const result = card(data.text || '(no text)');
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `outcome=${data.outcome} · route=${data.route} · instant=${data.instant_route} · lane=${data.lane} · cache=${data.cache_hit} · ${elapsed} ms`;
    result.append(meta);
  } catch (error) {
    ack.textContent = `Trial error: ${error.message}`;
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const text = input.value;
  input.value = '';
  send(text);
});
document.querySelectorAll('[data-prompt]').forEach(button => {
  button.addEventListener('click', () => send(button.dataset.prompt));
});
</script>
</body>
</html>
"""


class EngineClient:
    def __init__(self) -> None:
        if not ENGINE.is_file():
            raise SystemExit(f"Engine binary missing: {ENGINE}\nRun ./run.sh so it builds first.")
        env = os.environ.copy()
        env.pop("MUTE_LOCAL_MODEL_PORT", None)
        if PROVIDER_ENABLED:
            # Ansy opted in: key slots pass through untouched (values
            # are never read or logged here); engine still requires a
            # configured model (and Cloudflare endpoint) per provider.
            env["MUTE_PROVIDER_HTTP"] = "1"
        else:
            for name in KEY_SLOTS + PROVIDER_CONFIG:
                env.pop(name, None)
            env.pop("MUTE_PROVIDER_HTTP", None)
        env["MUTE_ENGINE_ALLOW_STANDIN"] = "1"
        self.process = subprocess.Popen(
            [str(ENGINE)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            env=env,
        )
        self.lock = threading.Lock()

    def submit(self, text: str) -> dict:
        payload = {
            "channel": "local",
            "sender": "local-trial",
            "message_id": uuid.uuid4().hex,
            "text": text,
            "now": str(int(time.time())),
        }
        with self.lock:
            assert self.process.stdin is not None
            assert self.process.stdout is not None
            self.process.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
            self.process.stdin.flush()
            line = self.process.stdout.readline()
        if not line:
            stderr = ""
            if self.process.stderr is not None:
                stderr = self.process.stderr.read()
            raise RuntimeError(f"engine stopped: {stderr.strip()}")
        return json.loads(line)

    def close(self) -> None:
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.process.kill()


def make_handler(engine: EngineClient):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 - stdlib API
            if self.path not in {"/", "/index.html"}:
                self.send_error(404)
                return
            body = HTML.encode("utf-8")
            self.send_response(200)
            self.send_header("content-type", "text/html; charset=utf-8")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self) -> None:  # noqa: N802 - stdlib API
            if self.path != "/api/message":
                self.send_error(404)
                return
            try:
                length = int(self.headers.get("content-length", "0"))
                if length <= 0 or length > 16_384:
                    raise ValueError("invalid request size")
                request = json.loads(self.rfile.read(length).decode("utf-8"))
                text = str(request.get("text", "")).strip()
                if not text:
                    raise ValueError("text is required")
                result = engine.submit(text)
                status = 200
            except Exception as exc:  # trial surface: report plainly, execute nothing else
                result = {"error": str(exc)}
                status = 400
            body = json.dumps(result, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("content-type", "application/json; charset=utf-8")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: object) -> None:
            print(f"{self.address_string()} {format % args}")

    return Handler


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the Mute local stand-in trial")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    engine = EngineClient()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(engine))
    mode = "provider opt-in (hard-public only)" if PROVIDER_ENABLED else "stand-in only"
    print(f"Mute LOCAL TRIAL ({mode}): http://127.0.0.1:{args.port}")
    if PROVIDER_ENABLED:
        print("Provider keys/config pass to the engine; private/unknown/simple stay local.")
    else:
        print("No real model/key/account/channel/publishing/money action is connected.")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        engine.close()


if __name__ == "__main__":
    main()
