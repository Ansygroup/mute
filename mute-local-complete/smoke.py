#!/usr/bin/env python3
import io, json, os, subprocess, sys, tempfile, time, urllib.request, zipfile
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
        nodes=d['graph']['nodes']
        assert all(16<=n['x']<=884 and n['y']>=16 for n in nodes), nodes
        for i,a in enumerate(nodes):
            for b in nodes[i+1:]:
                assert a['x']+220<=b['x'] or b['x']+220<=a['x'] or a['y']+80<=b['y'] or b['y']+80<=a['y'], (a,b)
        patch=json.dumps({'layout':2,'nodes':{'kernel':{'x':580,'y':78,'label':'Rust kernel (edited)'}}})
        d=req('/api/diagram/patch',{'patch':patch}); assert d['patch']['nodes']['kernel']['label']=='Rust kernel (edited)', d
        d=req('/api/diagram'); assert d['patch']['nodes']['kernel']['x']==580, d
        exp=req('/api/diagram/export.html'); assert 'Rust kernel (edited)' in exp and 'Shift+E' in exp and 'mute-diagram-patch.json' in exp and 'Mute graph' in exp
        assert 'REQUEST PATH' in exp and 'CONTROL &amp; STATE' in exp and 'viewBox="0 0 1120' in exp, exp[:400]
        d=req('/api/diagram/reset',{}); assert d['patch'] is None, d
        for t in ['architecture','workflow','sequence','timeline','tree','dataflow','lifecycle','erd','class','waterfall']:
            v=req('/api/diagram/view?type='+t); assert v['ok'] and v['type']==t and v['lanes'] and (v['nodes'] or v['items']), (t,v)
            for i,a in enumerate(v['nodes']):
                for b in v['nodes'][i+1:]:
                    assert a['x']+220<=b['x'] or b['x']+220<=a['x'] or a['y']+80<=b['y'] or b['y']+80<=a['y'], (t,a,b)
        diag=req('/api/diagram/diagnosis'); assert diag['ok'] and len(diag['findings'])>=5 and any('Channels' in f['title'] for f in diag['findings']), diag
        diff='diff --git a/src/main.rs b/src/main.rs\n+let api_key = 1;\n-old\ndiff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml\n+run: test\n'
        ex=req('/api/diagram/diff',{'diff':diff}); assert ex['adds']==2 and ex['dels']==1 and len(ex['files'])==2 and any('secret' in n for n in ex['notes']) and any('workflow' in n.lower() for n in ex['notes']), ex
        exc=req('/api/diagram/export.excalidraw'); assert exc['type']=='excalidraw' and len(exc['elements'])>=20, exc.keys()
        with urllib.request.urlopen(base+'/api/diagram/export.pptx',timeout=10) as resp: pptx=resp.read()
        assert pptx[:2]==b'PK', pptx[:8]
        z=zipfile.ZipFile(io.BytesIO(pptx)); names=z.namelist(); assert 'ppt/slides/slide1.xml' in names, names
        slide=z.read('ppt/slides/slide1.xml').decode(); assert 'Rust kernel' in slide and 'Mute graph' in slide
        assert z.testzip() is None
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
