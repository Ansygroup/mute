#!/usr/bin/env python3
"""Isolated FreeLLMAPI trial: local mock providers only + optional OVH keyless public probe."""
import json, os, subprocess, threading, time, urllib.request, urllib.error, statistics, signal, secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE = os.path.expanduser('~/workspace/accel-2026-12-26/58-freellmapi')
TRIAL = os.path.join(BASE, 'trial')
GW = 'http://127.0.0.1:19301'
hits = {'ok': 0, 'limited': 0, 'broken': 0}
lock = threading.Lock()

def make_handler(kind):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_GET(self):
            body = json.dumps({'object': 'list', 'data': [{'id': f'mock-{kind}', 'object': 'model'}]}).encode()
            self.send_response(200); self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
        def do_POST(self):
            n = int(self.headers.get('Content-Length', 0)); raw = self.rfile.read(n)
            with lock: hits[kind] += 1
            if kind == 'limited':
                body = json.dumps({'error': {'message': 'rate limited', 'type': 'rate_limit_error'}}).encode()
                self.send_response(429); self.send_header('Retry-After', '30')
            elif kind == 'broken':
                body = json.dumps({'error': {'message': 'boom'}}).encode()
                self.send_response(500)
            else:
                body = json.dumps({
                    'id': 'chatcmpl-mock', 'object': 'chat.completion', 'model': 'mock-ok',
                    'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': 'جواب وهمي: الرياض عاصمة السعودية.'}, 'finish_reason': 'stop'}],
                    'usage': {'prompt_tokens': 11, 'completion_tokens': 7, 'total_tokens': 18}}).encode()
                self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    return H

def req(method, url, body=None, token=None, timeout=60):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(url, data=data, method=method,
        headers={'Content-Type': 'application/json', **({'Authorization': f'Bearer {token}'} if token else {})})
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read() or b'{}'), time.perf_counter() - t0
    except urllib.error.HTTPError as e:
        raw = e.read()
        try: parsed = json.loads(raw or b'{}')
        except Exception: parsed = {'raw': raw[:300].decode('utf-8', 'replace')}
        return e.code, parsed, time.perf_counter() - t0
    except Exception as e:
        return 0, {'error': f'{type(e).__name__}: {e}'}, time.perf_counter() - t0

results = {}
servers = []
for kind, port in [('ok', 19101), ('limited', 19102), ('broken', 19103)]:
    s = ThreadingHTTPServer(('127.0.0.1', port), make_handler(kind))
    threading.Thread(target=s.serve_forever, daemon=True).start(); servers.append(s)

db = os.path.join(TRIAL, 'trial.db')
for suffix in ['', '-wal', '-shm']:
    try: os.remove(db + suffix)
    except FileNotFoundError: pass
env = {**os.environ, 'HOST': '127.0.0.1', 'PORT': '19301', 'CATALOG_SYNC_DISABLED': '1',
       'FREELLMAPI_UPDATE_CHECK': 'off', 'FREEAPI_DB_PATH': db, 'NODE_ENV': 'production',
       'ENCRYPTION_KEY': secrets.token_hex(32), 'CLIENT_DIST': os.path.join(TRIAL, 'no-client')}
log = open(os.path.join(BASE, 'trial-server.log'), 'w')
cmd = ['node', 'server/dist/index.js'] if os.environ.get('TRIAL_BUILT') else ['npx', 'tsx', 'server/src/index.ts']
proc = subprocess.Popen(cmd, cwd=TRIAL, env=env,
                        stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
try:
    up = False
    for _ in range(120):
        try:
            st, _, _ = req('GET', GW + '/api/auth/status', timeout=3)
            if st == 200: up = True; break
        except Exception: pass
        time.sleep(0.5)
    results['server_up'] = up
    ss = subprocess.run(['ss', '-tlnp'], capture_output=True, text=True).stdout
    results['bind_lines'] = [l.strip() for l in ss.splitlines() if '19301' in l]

    st, setup, _ = req('POST', GW + '/api/auth/setup',
                       {'email': 'trial@example.local', 'password': 'trial-password-123'})
    results['setup_status'] = st
    token = setup.get('token')
    st, key_resp, _ = req('GET', GW + '/api/settings/api-key', token=token)
    unified = key_resp.get('apiKey') or key_resp.get('key') or key_resp.get('unifiedApiKey')
    results['unified_key_obtained'] = bool(unified)

    # 1) No provider configured yet (keyless defaults may auto-enable: check)
    st, keys0, _ = req('GET', GW + '/api/keys', token=token)
    results['keys_at_start'] = st
    results['keys_at_start_body'] = json.dumps(keys0)[:500]
    st, chat0, dt0 = req('POST', GW + '/v1/chat/completions',
        {'model': 'auto', 'messages': [{'role': 'user', 'content': 'ما عاصمة السعودية؟'}]}, token=unified)
    results['no_provider'] = {'status': st, 'seconds': round(dt0, 3), 'body': json.dumps(chat0, ensure_ascii=False)[:400]}

    # Remove any auto-enabled keyless rows so mock measurement is clean
    rows = keys0 if isinstance(keys0, list) else keys0.get('keys', [])
    for row in rows:
        if isinstance(row, dict) and row.get('id'):
            req('DELETE', f"{GW}/api/keys/{row['id']}", token=token)
    results['auto_keyless_removed'] = len(rows)

    # 2) Register mock endpoints: limited first, ok second (fallback order by registration/priority?)
    for name, port in [('limited', 19102), ('ok', 19101)]:
        st, resp, _ = req('POST', GW + '/api/keys/custom',
            {'baseUrl': f'http://127.0.0.1:{port}/v1', 'model': f'mock-{name}',
             'apiKey': f'mock-key-{name}', 'label': f'mock-{name}'}, token=token)
        results[f'register_{name}'] = {'status': st, 'body': json.dumps(resp)[:300]}

    st, fb, _ = req('GET', GW + '/api/fallback', token=token)
    fb_rows = fb if isinstance(fb, list) else fb.get('models', [])
    results['fallback_chain'] = {'status': st, 'count': len(fb_rows),
        'mock_rows': [{k: r.get(k) for k in ('modelDbId','modelId','platform','priority','enabled','keyCount','contextWindow')} for r in fb_rows if 'mock' in str(r.get('modelId'))],
        'body': json.dumps(fb, ensure_ascii=False)[:600]}

    # Direct mock latency baseline
    direct = []
    for _ in range(10):
        _, _, dt = req('POST', 'http://127.0.0.1:19101/v1/chat/completions',
            {'model': 'mock-ok', 'messages': [{'role': 'user', 'content': 'سلام'}]})
        direct.append(dt)
    results['direct_mock_median_s'] = round(statistics.median(direct), 4)

    # Gateway latency to ok model (pinned)
    gw_times, gw_ok = [], 0
    for _ in range(10):
        st, resp, dt = req('POST', GW + '/v1/chat/completions',
            {'model': 'mock-ok', 'messages': [{'role': 'user', 'content': 'ما عاصمة السعودية؟'}]}, token=unified)
        gw_times.append(dt); gw_ok += (st == 200)
    results['gateway_ok'] = {'success': f'{gw_ok}/10', 'median_s': round(statistics.median(gw_times), 4)}

    # User-style chain ordering: put mocks first, as in dashboard
    st, resp, _ = req('PUT', GW + '/api/fallback',
        [{'modelDbId': 152, 'priority': 1, 'enabled': True},
         {'modelDbId': 153, 'priority': 2, 'enabled': True}], token=token)
    results['fallback_reorder'] = st

    # Fallback: auto should hit limited (429) then fall to ok, or route around after cooldown
    hits_before = dict(hits)
    auto_runs = []
    for i in range(5):
        st, resp, dt = req('POST', GW + '/v1/chat/completions',
            {'model': 'auto', 'messages': [{'role': 'user', 'content': 'اشرح باختصار ما هو التوجيه؟'}]}, token=unified)
        content = ''
        try: content = resp['choices'][0]['message']['content']
        except Exception: pass
        auto_runs.append({'status': st, 'seconds': round(dt, 3), 'model': resp.get('model'), 'content': content[:80]})
    results['auto_fallback_runs'] = auto_runs
    results['mock_hits_delta'] = {k: hits[k] - hits_before[k] for k in hits}

    # Pinned to limited model only: behaviour + cooldown visibility
    st, resp, dt = req('POST', GW + '/v1/chat/completions',
        {'model': 'mock-limited', 'messages': [{'role': 'user', 'content': 'سلام'}]}, token=unified)
    results['pinned_limited'] = {'status': st, 'seconds': round(dt, 3), 'body': json.dumps(resp, ensure_ascii=False)[:400]}

    st, keys_now, _ = req('GET', GW + '/api/keys', token=token)
    rows = keys_now if isinstance(keys_now, list) else keys_now.get('keys', [])
    results['key_rows'] = [{k: r.get(k) for k in ('id','platform','status','enabled','baseUrl')} for r in rows if isinstance(r, dict)]

    # Usage tracking
    st, analytics, _ = req('GET', GW + '/api/analytics/summary', token=token)
    results['analytics_status'] = st
    results['analytics_body'] = json.dumps(analytics, ensure_ascii=False)[:800]
    st, logs, _ = req('GET', GW + '/api/logs?limit=5', token=token)
    results['logs_status'] = st
    results['logs_body'] = json.dumps(logs, ensure_ascii=False)[:800]

    # 3) Keyless providers offered by catalog
    st, keyless, _ = req('GET', GW + '/api/keys/keyless-available', token=token)
    results['keyless_available'] = {'status': st, 'body': json.dumps(keyless, ensure_ascii=False)[:500]}

    # OVH anonymous documented probe, public synthetic Arabic only, one request
    if os.environ.get('SKIP_OVH'):
        results['ovh_keyless_probe'] = 'skipped this run'
    st, resp, dt = (0, {}, 0) if os.environ.get('SKIP_OVH') else req('POST', 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions',
        {'model': 'Meta-Llama-3_3-70B-Instruct',
         'messages': [{'role': 'user', 'content': 'ما عاصمة السعودية؟ أجب بكلمة واحدة.'}],
         'max_tokens': 20}, timeout=30)
    content = ''
    try: content = resp['choices'][0]['message']['content']
    except Exception: pass
    if not os.environ.get('SKIP_OVH'):
        results['ovh_keyless_probe'] = {'status': st, 'seconds': round(dt, 2), 'content': content[:120],
                                        'error': json.dumps(resp.get('error', ''), ensure_ascii=False)[:200] if st != 200 else ''}
finally:
    try: os.killpg(proc.pid, signal.SIGTERM)
    except Exception: pass
    try: proc.wait(timeout=10)
    except Exception:
        try: os.killpg(proc.pid, signal.SIGKILL)
        except Exception: pass
    for s in servers: s.shutdown()
    log.close()

print(json.dumps(results, ensure_ascii=False, indent=1))
with open(os.path.join(BASE, 'trial-results.json'), 'w') as f:
    json.dump(results, f, ensure_ascii=False, indent=1)
