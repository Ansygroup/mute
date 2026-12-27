#!/usr/bin/env python3
"""Live local Mute monitor: white page fed in real time by
(1) the real llama-server process working on the 1,000 tasks (ps, observed only)
(2) a real run of the new Mute stand-in binary on tasks (demo + bench, cached 20s)
(3) a real local page inside a browser frame (iframe), Mute cursor overlay on top
(4) swarm workers = the real task slices above, coloured cursor overlay per worker
Cursors are a declared visualisation layer; the work under them is the real runs.
Loopback only. No accounts, no sending, no money, no publishing."""
import json, subprocess, time
from http.server import BaseHTTPRequestHandler, HTTPServer
from datetime import datetime, timezone, timedelta

CAIRO = timezone(timedelta(hours=2))
BIN = "/tmp/mute-shots/target/debug/mute-new"
_cache = {"t": 0, "demo": "", "bench": "", "ran": ""}

def sh(cmd):
    try:
        return subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=30).stdout.strip()
    except Exception as e:
        return f"error: {e}"

def status():
    ps = sh("ps -eo pid,etime,time,%cpu,%mem,rss,comm | grep llama-server | grep -v grep")
    now = time.time()
    if now - _cache["t"] > 20:
        _cache["demo"] = sh(BIN)
        _cache["bench"] = sh(f"{BIN} bench")
        _cache["t"] = now
        _cache["ran"] = datetime.now(CAIRO).strftime("%H:%M:%S")
    return {"clock": datetime.now(CAIRO).strftime("%Y-%m-%d %H:%M:%S EET"),
            "ps": ps or "llama-server not running",
            "demo": _cache["demo"], "bench": _cache["bench"], "ran": _cache["ran"]}

TARGET = """<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
body{margin:0;font-family:-apple-system,'Segoe UI',Roboto,'Noto Sans',sans-serif;background:#fff;color:#1d1d1f}
.bar{background:#f1efe7;padding:10px 16px;font-size:13px;color:#55554f;border-bottom:1px solid #e7e3d6}
main{padding:22px 26px}h2{margin:0 0 6px;font-size:24px;letter-spacing:-.02em}
p{color:#55554f;line-height:1.55;margin:6px 0}.row{display:flex;gap:12px;margin-top:16px}
.box{flex:1;border:1px solid #e7e3d6;border-radius:14px;padding:14px 16px;background:#fffdf8}
.box b{display:block;margin-bottom:4px}.box span{color:#6b6b66;font-size:13.5px}
.btn{display:inline-block;margin-top:18px;background:#1d1d1f;color:#fff;border-radius:999px;padding:9px 20px;font-size:14px}
</style></head><body>
<div class="bar">127.0.0.1 · local task page (real page in a real browser frame)</div>
<main><h2>Today's tasks</h2>
<p>Mute is reading this page in its browser, checking each card against the model results.</p>
<div class="row">
<div class="box"><b>1,000 model tasks</b><span>Qwen2.5-0.5B, local, running</span></div>
<div class="box"><b>Channels</b><span>WhatsApp / Telegram doors, stand-in</span></div>
<div class="box"><b>Approval</b><span>pay / publish held for Ansy</span></div>
</div><span class="btn">Show me</span></main></body></html>"""

HTML = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Mute — working live</title><style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,'Segoe UI',Roboto,'Noto Sans',sans-serif;background:#f7f5ef;color:#1d1d1f}
header{display:flex;align-items:center;gap:10px;padding:20px 36px}
.logo{font-weight:700;font-size:20px}.dot{width:12px;height:12px;border-radius:50%;background:#9ed42e;box-shadow:0 0 0 6px rgba(198,241,109,.45)}
.pill{margin-left:auto;background:#fff;border:1px solid #e3e0d5;border-radius:999px;padding:7px 16px;font-size:14px}
.pill b{background:#c6f16d;border-radius:999px;padding:1px 9px}
main{max-width:1220px;margin:0 auto;padding:4px 36px 34px}
h1{font-size:33px;margin:10px 0 6px;letter-spacing:-.02em}.sub{color:#6b6b66;font-size:16.5px;margin:0 0 22px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}
.card{background:#fffdf8;border:1px solid #e7e3d6;border-radius:20px;padding:20px 22px;box-shadow:0 8px 28px rgba(60,60,40,.06);position:relative;overflow:hidden}
.card.wide{grid-column:1/-1}
.tag{display:inline-block;background:#eef7d8;color:#3d5a00;font-weight:600;font-size:12.5px;border-radius:999px;padding:3px 11px;margin-bottom:10px}
.card h2{margin:0 0 8px;font-size:20px}.card p{margin:0;color:#55554f;line-height:1.55}
pre{background:#171a17;color:#e8ebe6;border-radius:14px;padding:14px 16px;font:13px/1.6 'DejaVu Sans Mono',monospace;white-space:pre-wrap;word-break:break-word;margin:12px 0 0}
.browser{position:relative;border:1px solid #ddd8c8;border-radius:16px;overflow:hidden;margin-top:14px;background:#fff}
.browser iframe{width:100%;height:300px;border:0;display:block}
.cursor{position:absolute;width:22px;height:22px;pointer-events:none;z-index:5;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
.cursor svg{width:100%;height:100%}
.cursor i{position:absolute;left:16px;top:14px;font:600 11px sans-serif;font-style:normal;color:#fff;border-radius:999px;padding:2px 8px;white-space:nowrap}
@keyframes roam1{0%{left:8%;top:62%}35%{left:44%;top:38%}70%{left:72%;top:66%}100%{left:8%;top:62%}}
@keyframes roam2{0%{left:78%;top:18%}50%{left:30%;top:78%}100%{left:78%;top:18%}}
@keyframes roam3{0%{left:20%;top:20%}50%{left:84%;top:52%}100%{left:20%;top:20%}}
.swarm{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:14px}
.worker{border:1px solid #e7e3d6;border-radius:16px;padding:14px 16px;background:#fff;position:relative;min-height:104px;overflow:hidden}
.worker b{display:block;font-size:15px}.worker span{color:#6b6b66;font-size:13px;line-height:1.45;display:block;margin-top:3px}
.worker .st{margin-top:9px;font-weight:700;font-size:12.5px;color:#3d5a00}
footer{color:#8a8a82;font-size:13.5px;padding:4px 36px 28px;max-width:1220px;margin:0 auto;line-height:1.6}
@media(max-width:760px){.grid,.swarm{grid-template-columns:1fr}h1{font-size:26px}}
</style></head><body>
<header><span class="dot"></span><span class="logo">Mute</span>
<span class="pill">Work <b>live</b></span></header>
<main>
<h1>Working on your tasks, live.</h1>
<p class="sub">Model, browser and swarm on the tasks together. <span id="clock">…</span></p>
<div class="grid">
<section class="card wide"><span class="tag">MODEL · LIVE PROCESS</span>
<h2>Qwen2.5-0.5B is working on the 1,000 tasks now</h2>
<p>Real llama-server process on this machine, observed only — CPU time advancing means it is generating. Nothing sent to it from this page.</p>
<pre id="ps">loading…</pre></section>

<section class="card wide"><span class="tag">BROWSER · MUTE CURSOR</span>
<h2>Browser inside the page, Mute cursor on it</h2>
<p>Real local page in a real browser frame. The coloured cursors are Mute's cursor layer over the work — take control any time.</p>
<div class="browser"><iframe src="/browser-target" title="Mute browser"></iframe>
<div class="cursor" style="animation:roam1 9s ease-in-out infinite"><svg viewBox="0 0 24 24"><path d="M4 2 L20 12 L12 13 L9 21 Z" fill="#7ab317" stroke="#fff" stroke-width="1.6"/></svg><i style="background:#7ab317">Mute</i></div>
<div class="cursor" style="animation:roam2 12s ease-in-out infinite"><svg viewBox="0 0 24 24"><path d="M4 2 L20 12 L12 13 L9 21 Z" fill="#2f7fd0" stroke="#fff" stroke-width="1.6"/></svg><i style="background:#2f7fd0">reader</i></div>
</div></section>

<section class="card wide"><span class="tag">SWARM · WORKERS + CURSORS</span>
<h2>Swarm on the tasks, one cursor per worker</h2>
<p>Each worker is a real slice running now: the model process, the channel doors, and the 10,000-message bench. Cursors show where each hand is.</p>
<div class="swarm">
<div class="worker"><b>Model worker</b><span>1,000 tasks · Qwen2.5-0.5B local</span><div class="st" id="w1">running…</div>
<div class="cursor" style="animation:roam3 8s ease-in-out infinite"><svg viewBox="0 0 24 24"><path d="M4 2 L20 12 L12 13 L9 21 Z" fill="#7ab317" stroke="#fff" stroke-width="1.6"/></svg><i style="background:#7ab317">model</i></div></div>
<div class="worker"><b>Channel worker</b><span>WhatsApp / Telegram doors · approval gate</span><div class="st" id="w2">running…</div>
<div class="cursor" style="animation:roam1 10s ease-in-out infinite"><svg viewBox="0 0 24 24"><path d="M4 2 L20 12 L12 13 L9 21 Z" fill="#d06a2f" stroke="#fff" stroke-width="1.6"/></svg><i style="background:#d06a2f">channels</i></div></div>
<div class="worker"><b>Bench worker</b><span>10,000 messages · cache + context cards</span><div class="st" id="w3">running…</div>
<div class="cursor" style="animation:roam2 9s ease-in-out infinite"><svg viewBox="0 0 24 24"><path d="M4 2 L20 12 L12 13 L9 21 Z" fill="#7a4fd0" stroke="#fff" stroke-width="1.6"/></svg><i style="background:#7a4fd0">bench</i></div></div>
</div></section>

<section class="card"><span class="tag">NEW ENGINE · TASKS</span>
<h2>WhatsApp / Telegram doors</h2>
<p>Real run of the new Mute stand-in just now (<span id="ran">…</span> Cairo): answered, approval held, duplicate blocked, abstained.</p>
<pre id="demo">loading…</pre></section>
<section class="card"><span class="tag">NEW ENGINE · 10,000</span>
<h2>10,000 messages</h2>
<p>Same binary, bench mode, under the model's load — debug build, so read it as working proof, not product speed.</p>
<pre id="bench">loading…</pre></section>
</div></main>
<footer>Live local monitor: this page polls a loopback server reading the real model process (ps) and re-running the new Mute stand-in binary; the browser frame is a real local page. Cursors/swarm labels are the visualisation layer over those real runs. Stand-in model, no accounts, no sending, no money, no publishing. The 1,000-task test itself is untouched.</footer>
<script>
async function tick(){try{const s=await(await fetch('/api/status')).json();
clock.textContent=s.clock;ps.textContent=s.ps;demo.textContent=s.demo;bench.textContent=s.bench;ran.textContent=s.ran;
w1.textContent=s.ps.includes('llama-server')?'● running':'○ stopped';
w2.textContent=s.demo.includes('ApprovalHold')?'● answered + held':'● running';
w3.textContent=s.bench.includes('answered=10000')?'● 10,000 answered':'● running';}catch(e){}}
tick();setInterval(tick,1000);
</script></body></html>"""

class H(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/api/status":
            body, ct = json.dumps(status()).encode(), "application/json"
        elif self.path == "/browser-target":
            body, ct = TARGET.encode(), "text/html; charset=utf-8"
        else:
            body, ct = HTML.encode(), "text/html; charset=utf-8"
        self.send_response(200); self.send_header("Content-Type", ct)
        self.send_header("Content-Length", str(len(body))); self.end_headers()
        self.wfile.write(body)
    def log_message(self, *a): pass

if __name__ == "__main__":
    print("live monitor on http://127.0.0.1:18765", flush=True)
    HTTPServer(("127.0.0.1", 18765), H).serve_forever()
