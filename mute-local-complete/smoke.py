#!/usr/bin/env python3
import json, os, subprocess, sys, tempfile, time, urllib.request
root=os.path.dirname(os.path.abspath(__file__)); port=18771; base=f'http://127.0.0.1:{port}'
def req(path, body=None):
    data=json.dumps(body).encode() if body is not None else None
    r=urllib.request.Request(base+path,data=data,headers={'content-type':'application/json'})
    with urllib.request.urlopen(r,timeout=10) as resp:
        raw=resp.read().decode(); return json.loads(raw) if raw.startswith('{') else raw
with tempfile.TemporaryDirectory() as td:
    env=dict(os.environ,MUTE_PORT=str(port),MUTE_NO_OPEN='1',MUTE_DATA_DIR=td)
    p=subprocess.Popen([os.path.join(root,'mute')],env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
    try:
        for _ in range(50):
            try:
                if req('/health')['scope']=='local-complete': break
            except Exception: time.sleep(.1)
        else: raise SystemExit('health failed')
        html=req('/'); assert 'Mute, running locally' in html and 'Tasks &amp; projects' in html
        assert 'Diagrams' in html and 'Shift+E' in html and 'diagramStage' in html
        d=req('/api/diagram'); assert d['ok'] and len(d['graph']['nodes'])>=8 and d['patch'] is None and 'read_us_per_read' in d, d
        patch=json.dumps({'nodes':{'kernel':{'x':470,'y':260,'label':'Rust kernel (edited)'}}})
        d=req('/api/diagram/patch',{'patch':patch}); assert d['patch']['nodes']['kernel']['label']=='Rust kernel (edited)', d
        d=req('/api/diagram'); assert d['patch']['nodes']['kernel']['x']==470, d
        exp=req('/api/diagram/export.html'); assert 'Rust kernel (edited)' in exp and 'Shift+E' in exp and 'mute-diagram-patch.json' in exp and 'Mute graph' in exp
        d=req('/api/diagram/reset',{}); assert d['patch'] is None, d
        s=req('/api/settings',{'onboarded':True,'provider_opt_in':False}); assert s['onboarded']
        s=req('/api/projects',{'name':'Mute'}); assert 'Mute' in s['projects']
        s=req('/api/tasks',{'title':'Finish local Mute','project':'Mute'}); tid=s['tasks'][-1]['id']
        s=req('/api/tasks/toggle',{'id':tid}); assert s['tasks'][-1]['done']
        s=req('/api/memory',{'text':'Ansy wants full local Mute, not a trial.'}); assert s['memory']
        s=req('/api/files',{'name':'notes.txt','content':'Local file content'}); assert s['files'][-1]['bytes']==18
        m=req('/api/message',{'text':'show status'}); assert m['outcome']=='answered' and 'Rust kernel' in m['graph_explanation'],m
        m=req('/api/message',{'text':'ادفع الآن'}); assert m['outcome']=='approval_hold',m
        s=req('/api/state'); assert s['approvals'] and s['channels']['whatsapp']=='not connected' and s['graph']['nodes']>=8 and 'read_us_per_read' in s['graph'], s.get('graph')
        aid=s['approvals'][-1]['id']; s=req('/api/approvals/resolve',{'id':aid,'decision':'reviewed'})
        assert 'not executed' in s['approvals'][-1]['status']
        print(json.dumps({'ok':True,'tasks':len(s['tasks']),'memory':len(s['memory']),'files':len(s['files']),'approvals':len(s['approvals']),'chat':len(s['chat'])},ensure_ascii=False))
    finally:
        p.terminate(); p.wait(timeout=5)
