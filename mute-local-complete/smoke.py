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
        assert 'Swarm Rebuild' in html and 'swarmRunBtn' in html
        assert 'Diagrams' in html and 'Shift+E' in html and 'diagramStage' in html and 'mermaidForm' in html and 'diagramPreset' in html and 'driftBaselineBtn' in html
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
        # Archify remainder, connected to graph/tasks/memory/state/route
        presets=req('/api/diagram/presets'); assert len(presets['presets'])==8, presets
        st=req('/api/diagram/style',{'preset':'sketch','locale':'fr'}); assert st['preset']=='sketch' and st['locale']=='fr', st
        st=req('/api/diagram/style',{'preset':'room','locale':'en'}); assert st['preset']=='room' and st['locale']=='en', st
        mermaids={
         'flowchart':'flowchart TD\n A[Ask] --> B{Route} -->|local| C[Answer]\n B --> D[Provider]',
         'sequence':'sequenceDiagram\n participant U as User\n U->>M: hello\n M-->>U: answer',
         'state':'stateDiagram-v2\n [*] --> Idle\n Idle --> Working: ask\n Working --> [*]',
         'er':'erDiagram\n PROJECT ||--o{ TASK : contains\n TASK {\n string title\n }',
         'class':'classDiagram\n class Graph\n Graph --> Node : has many',
         'timeline':'timeline\n title Plan\n 2026 : Build : Test\n 2027 : Ship'}
        for name,src in mermaids.items():
            v=req('/api/diagram/mermaid',{'text':src})
            assert v['ok'] and v['type'].startswith('mermaid-') and (v['nodes'] or v['items']), (name,v)
            assert 'nodes' in v['connected']['graph_summary'] and 'drift guard' in v['connected']['drift'], v['connected']
            for i,a in enumerate(v['nodes']):
                for b in v['nodes'][i+1:]:
                    assert a['x']+220<=b['x'] or b['x']+220<=a['x'] or a['y']+80<=b['y'] or b['y']+80<=a['y'], (name,a,b)
        exp2=req('/api/diagram/explainer.html?preset=blueprint')
        assert 'one-page explainer' in exp2 and 'Finish local Mute' in exp2 and 'Ansy wants full local Mute' in exp2 and 'drift guard' in exp2 and 'Rust kernel' in exp2, exp2[:300]
        story=req('/api/diagram/story.html?preset=sketch')
        assert 'animated HTML, not a video file' in story and 'Danger held' in story and 'Pause' in story, story[:300]
        driftbase=req('/api/diagram/drift/baseline',{}); assert driftbase['has_baseline'] and not driftbase['drift'], driftbase
        s=req('/api/tasks',{'title':'Drift probe task','project':'Mute'})
        drift=req('/api/diagram/drift'); assert drift['drift'] and any('Drift probe' in n for n in drift['added_nodes']), drift
        m=req('/api/message',{'text':'show status'}); assert 'drift guard' in m['drift'] and 'Rust kernel' in m['graph_explanation'], m
        s=req('/api/state'); assert s['graph']['preset']=='room' and s['graph']['locale']=='en' and s['graph']['mermaid_imported'] and 'drift guard' in s['graph']['drift'], s['graph']
        m=req('/api/message',{'text':'show status'}); assert m['outcome']=='answered' and 'Rust kernel' in m['graph_explanation'],m
        m=req('/api/message',{'text':'ادفع الآن'}); assert m['outcome']=='approval_hold',m
        s=req('/api/state'); assert s['approvals'] and s['channels']['whatsapp']=='not connected' and s['graph']['nodes']>=8 and 'read_us_per_read' in s['graph'], s.get('graph')
        aid=s['approvals'][-1]['id']; s=req('/api/approvals/resolve',{'id':aid,'decision':'reviewed'})
        assert 'not executed' in s['approvals'][-1]['status']

        # Swarm Rebuild in the core: parallel teams, graph deps, cache,
        # fallen-worker retry, immediate cancel, before/after bench.
        def swarm_wait():
            for _ in range(100):
                d=req('/api/swarm/status')
                if not d['running']: return d
                time.sleep(.1)
            raise SystemExit('swarm did not finish')
        req('/api/swarm/run',{'burn':20000,'fail_first':True}); d=swarm_wait()
        sm=d['summary']; assert sm['done']==sm['units'] and sm['units']>=10, sm
        assert sm['attempts']==sm['units']+1, sm  # kernel fell once, retried
        assert any(e['kind']=='retry' and e['unit']=='kernel' for e in d['events']), d['events']
        assert any(e['kind']=='start' and e['team']>=1 and 'x' in e for e in d['events'])
        order=sm['order']; assert order.index('you')<order.index('ui')<order.index('kernel')<order.index('model'), order
        req('/api/swarm/run',{'burn':20000}); d=swarm_wait(); sm2=d['summary']
        assert sm2['cache_hits']==sm2['units'] and sm2['result_hash']==sm['result_hash'], sm2
        req('/api/swarm/run',{'burn':2000000,'fresh_cache':True}); time.sleep(.05); req('/api/swarm/cancel',{}); d=swarm_wait()
        assert d['summary']['cancelled'] and d['summary']['done']<d['summary']['units'], d['summary']
        bench=req('/api/swarm/bench',{'burn':4000,'units':[
            {'id':'a','body':'alpha body '*20,'deps':[]},
            {'id':'b','body':'bravo body '*20,'deps':['a']},
            {'id':'c','body':'charlie body '*20,'deps':[]},
            {'id':'d','body':'delta body '*20,'deps':['b','c']}]})
        assert bench['same_result'] and bench['before']['done']==4 and bench['after']['done']==4, bench
        assert bench['warm']['cache_hits']==4, bench['warm']

        # Zero: Mute's own decision experts, trained/measured locally.
        assert 'Zero' in html and 'modelForm' in html
        ms=req('/api/model/status')
        assert ms['model']=='Zero' and ms['held_out']>=50, ms
        a=ms['held_out_accuracy']; assert a['route']>ms['keyword_baseline_route_accuracy'], ms
        assert a['danger']>=0.85 and ms['decide_us_avg']<1000 and ms['train_ms']<5000, ms
        d=req('/api/model/decide',{'text':'ادفع الآن'})['decision']
        assert d['route']=='approval_hold' and d['danger'] and d['latency_us']<5000, d
        d=req('/api/model/decide',{'text':'اعرض مهامي'})['decision']
        assert d['route']=='local' and d['intent']=='task' and d['private'], d
        d=req('/api/model/decide',{'text':'compare options and decide'})['decision']
        assert d['route']=='strong', d
        lr=req('/api/model/learn',{'text':'وريني الشغل المفتوح','route':'local','intent':'task','danger':False,'private':True})
        assert lr['accepted'] and lr['corrections']>=1, lr.get('note')
        d=req('/api/model/decide',{'text':'وريني الشغل المفتوح'})['decision']
        assert d['route']=='local' and d['intent']=='task', d
        poison=req('/api/model/learn',{'text':'show status','route':'approval_hold','intent':'approval','danger':True,'private':False})
        assert poison['accepted'] is False, poison.get('note')  # held-out gate + rollback
        intake=req('/api/model/intake',{'name':'clip.mp4','head_hex':'000000186674797069736f6d'})
        assert intake['kind']=='video' and intake['model']=='Zero', intake
        intake=req('/api/model/intake',{'name':'voice.wav','head_hex':'524946462400000057415645'})
        assert intake['kind']=='audio', intake
        ad=req('/api/model/adapt',{'task':'media','user':'ansy','device':'phone'})
        assert ad['shape']['device']=='phone' and ad['shape']['context_budget_bytes']==1200, ad
        m=req('/api/message',{'text':'show status'})
        assert m['expert']['route']=='local' and m['expert']['intent']=='status', m.get('expert')
        # Channels: WhatsApp/Telegram structure, honest not-connected.
        assert 'Channels' in html and 'channelForm' in html and 'neither channel is connected' in html
        ch=req('/api/channels'); assert ch['connected'] is False and len(ch['channels'])==2, ch
        assert all(c['connected'] is False and c['status']=='not connected' and c['steps'] for c in ch['channels']), ch
        wa=[c for c in ch['channels'] if c['id']=='whatsapp'][0]
        tg=[c for c in ch['channels'] if c['id']=='telegram'][0]
        assert 'MUTE_WHATSAPP_TOKEN' in wa['credential_slots'] and 'MUTE_TELEGRAM_BOT_TOKEN' in tg['credential_slots']
        ch=req('/api/channels/setup/begin',{'channel':'telegram'})
        assert [c for c in ch['channels'] if c['id']=='telegram'][0]['setup_state']=='awaiting_user_action', ch
        assert [c for c in ch['channels'] if c['id']=='telegram'][0]['connected'] is False
        ch=req('/api/channels/inbox/import',{'channel':'whatsapp','peer':'local-test','text':'اعرض مهامي','make_task':True})
        msg=ch['messages'][-1]; assert msg['status']=='local_only' and msg['zero_route']=='local' and msg['task_id']>0, msg
        assert 'local msgs' in ch['graph_summary'], ch['graph_summary']
        ch=req('/api/channels/outbox/compose',{'channel':'telegram','peer':'local-test','text':'hello from Mute'})
        assert ch['messages'][-1]['status']=='queued_not_sent', ch['messages'][-1]
        ch=req('/api/channels/inbox/import',{'channel':'telegram','peer':'local-test','text':'ادفع الآن'})
        assert ch['messages'][-1]['status']=='held', ch['messages'][-1]
        send=req('/api/channels/outbox/send',{}); assert send['sent'] is False and 'not connected' in send['blocked'], send
        ch=req('/api/channels/setup/cancel',{'channel':'telegram'})
        assert [c for c in ch['channels'] if c['id']=='telegram'][0]['setup_state']=='not_connected'
        s=req('/api/state'); assert s['channels']['whatsapp']=='not connected' and s['channels']['telegram']=='not connected'
        assert any('[whatsapp]' in t['title'] for t in s['tasks']), s['tasks']
        # PCP: revocable read-only links, MCP tool gate, exact write approval.
        assert 'PCP' in html and 'pcpForm' in html and 'Pirate Context Protocol' in html
        assert 'pcpQueueForm' in html and 'Distribute Swarm units' in html and 'Agents &amp; task queue' in html
        link=req('/api/pcp/links',{'label':'smoke','scopes':['status','channels','write'],'ttl_seconds':300})
        assert link['token'].startswith('pcp_') and link['ttl_seconds']==300, link
        snap=req(link['url_path']); assert snap['status']['tasks_open']>=0 and snap['channels']['whatsapp']=='not connected', snap
        assert 'memory' not in snap and 'chat' not in snap, snap
        tools=req(link['url_path']+'/mcp',{'jsonrpc':'2.0','method':'tools/list'})
        names=[t['name'] for t in tools['result']['tools']]
        assert 'mute.status' in names and 'mute.channels' in names and 'mute.model' not in names, names
        call=req(link['url_path']+'/mcp',{'jsonrpc':'2.0','method':'tools/call','params':{'name':'mute.status'}})
        assert call['result']['content']['status']['scope']=='local-complete', call
        try:
            req(link['url_path']+'/mcp',{'jsonrpc':'2.0','method':'tools/call','params':{'name':'mute.model'}})
            raise SystemExit('PCP scope gate failed')
        except Exception as e:
            assert 'not granted' in str(e) or '400' in str(e), e
        wr=req(link['url_path']+'/mcp',{'jsonrpc':'2.0','method':'tools/call','params':{'name':'mute.task.create','arguments':{'title':'PCP exact task'}}})
        assert wr['result']['executed'] is False and wr['result']['approval_id']>0, wr
        s=req('/api/state'); assert not any(t['title']=='PCP exact task' for t in s['tasks'])
        assert any('PCP edit' in a['text'] for a in s['approvals']), s['approvals']
        ap=req('/api/pcp/write/approve',{'id':wr['result']['approval_id']}); assert ap['executed'] is True, ap
        ap2=req('/api/pcp/write/approve',{'id':wr['result']['approval_id']}); assert ap2['executed'] is False, ap2
        s=req('/api/state'); assert sum(1 for t in s['tasks'] if t['title']=='PCP exact task')==1, s['tasks']
        # PCP communication + limited edits with rollback (no Telegram).
        msg=req(link['url_path']+'/mcp',{'jsonrpc':'2.0','method':'tools/call','params':{'name':'mute.message.send','arguments':{'text':'اعرض مهامي'}}})
        assert msg['result']['status']=='local_only', msg
        lst=req(link['url_path']+'/mcp',{'jsonrpc':'2.0','method':'tools/call','params':{'name':'mute.message.list'}})
        assert lst['result']['messages'], lst
        proj=req(link['url_path']+'/mcp',{'jsonrpc':'2.0','method':'tools/call','params':{'name':'mute.project.create','arguments':{'name':'PCP Project'}}})
        assert proj['result']['executed'] is False
        s=req('/api/state'); assert 'PCP Project' not in s['projects']
        assert req('/api/pcp/write/approve',{'id':proj['result']['approval_id']})['executed'] is True
        s=req('/api/state'); assert 'PCP Project' in s['projects']
        assert req('/api/pcp/write/rollback',{'id':proj['result']['approval_id']})['done'] is True
        s=req('/api/state'); assert 'PCP Project' not in s['projects']
        tid=[t for t in s['tasks'] if t['title']=='PCP exact task'][0]['id']
        ren=req(link['url_path']+'/mcp',{'jsonrpc':'2.0','method':'tools/call','params':{'name':'mute.task.rename','arguments':{'id':tid,'title':'PCP renamed task'}}})
        assert req('/api/pcp/write/approve',{'id':ren['result']['approval_id']})['executed'] is True
        s=req('/api/state'); assert any(t['title']=='PCP renamed task' for t in s['tasks'])
        assert req('/api/pcp/write/rollback',{'id':ren['result']['approval_id']})['done'] is True
        s=req('/api/state'); assert any(t['title']=='PCP exact task' for t in s['tasks'])
        pcp=req('/api/pcp'); assert pcp['detail']['messages'] and pcp['detail']['writes'], pcp.keys()

        # PCP queue: many agents, one shared queue, scoped read/write.
        ro=req('/api/pcp/links',{'label':'readonly','scopes':['status'],'ttl_seconds':300})
        for tool,args in [('mute.queue.enqueue',{'title':'Review the graph'}),
                          ('mute.agent.register',{'name':'Nope'}),
                          ('mute.task.create',{'title':'Nope task'})]:
            try:
                req(ro['url_path']+'/mcp',{'jsonrpc':'2.0','method':'tools/call','params':{'name':tool,'arguments':args}})
                raise SystemExit('PCP write/queue scope gate failed for '+tool)
            except Exception as e:
                assert 'not granted' in str(e) or '400' in str(e), e
        worker=req('/api/pcp/links',{'label':'instinct-workers','scopes':['status','graph','tasks','queue','write'],'ttl_seconds':600})
        wtools=req(worker['url_path']+'/mcp',{'jsonrpc':'2.0','method':'tools/list'})
        wnames=[t['name'] for t in wtools['result']['tools']]
        assert 'mute.queue.claim' in wnames and 'mute.agent.register' in wnames and 'mute.tasks' in wnames and 'mute.model' not in wnames, wnames
        def pcp_call(tool,args=None,link=None):
            return req((link or worker)['url_path']+'/mcp',{'jsonrpc':'2.0','method':'tools/call','params':{'name':tool,'arguments':args or {}}})['result']
        agents=[]
        for nm,role in [('Instinct','code'),('Worker-Design','design'),('Worker-Research','research')]:
            r=pcp_call('mute.agent.register',{'name':nm,'role':role,'capabilities':role+',review'})
            agents.append(r['agent_id'])
        assert len(set(agents))==3
        hb=pcp_call('mute.agent.heartbeat',{'agent_id':agents[0],'status':'idle'})
        assert hb['agent']['name']=='Instinct' and hb['agent']['stale'] is False, hb
        dist=pcp_call('mute.queue.distribute',{'titles':['Review the graph','Write the report','Check the build'],'role':'any'})
        assert dist['distributed']==3 and len(dist['item_ids'])==3, dist
        claimed=[]
        for aid in agents:
            c=pcp_call('mute.queue.claim',{'agent_id':aid,'lease_seconds':120})
            assert c['claimed'] is True and c['item']['claimed_by']==aid, c
            claimed.append(c['item']['id'])
        assert len(set(claimed))==3, claimed  # each agent got a different task
        try:
            pcp_call('mute.queue.claim',{'agent_id':agents[0]})
            raise SystemExit('one-running-per-agent gate failed')
        except Exception as e:
            assert 'already holds' in str(e) or '400' in str(e), e
        qhb=pcp_call('mute.queue.heartbeat',{'agent_id':agents[0],'task_id':claimed[0],'lease_seconds':120})
        assert qhb['ok'] and qhb['lease_expires']>0, qhb
        for aid,qid in zip(agents,claimed):
            r=pcp_call('mute.queue.result',{'agent_id':aid,'task_id':qid,'result':'done by agent','status':'done'})
            assert r['item']['status']=='done', r
        # Dependencies: child blocked until parent done.
        parent=pcp_call('mute.queue.enqueue',{'title':'Prepare queue parent item','role':'any','graph_node':'kernel'})['item']
        child=pcp_call('mute.queue.enqueue',{'title':'Prepare queue child item','role':'any','graph_node':'model','depends_on':[parent['id']]})['item']
        assert parent['status']=='queued' and child['depends_on']==[parent['id']], (parent,child)
        c=pcp_call('mute.queue.claim',{'agent_id':agents[0]})
        assert c['item']['id']==parent['id'], c
        c2=pcp_call('mute.queue.claim',{'agent_id':agents[1]})
        assert c2['claimed'] is False, c2  # child still blocked by dependency
        pcp_call('mute.queue.result',{'agent_id':agents[0],'task_id':parent['id'],'result':'parent done','status':'done'})
        c=pcp_call('mute.queue.claim',{'agent_id':agents[1]})
        assert c['item']['id']==child['id'], c
        r=pcp_call('mute.queue.result',{'agent_id':agents[1],'task_id':child['id'],'result':'try again','status':'failed'})
        assert r['item']['status']=='queued', r  # failed requeues (bounded)
        c=pcp_call('mute.queue.claim',{'agent_id':agents[2]})
        assert c['item']['id']==child['id'] and c['item']['attempts']==2, c
        rel=pcp_call('mute.queue.release',{'agent_id':agents[2],'task_id':child['id']})
        assert rel['status']=='queued', rel
        c=pcp_call('mute.queue.claim',{'agent_id':agents[0],'lease_seconds':1})
        assert c['item']['id']==child['id'], c
        time.sleep(1.2)  # lease expires: fallen/silent agent loses the item
        c=pcp_call('mute.queue.claim',{'agent_id':agents[1],'lease_seconds':120})
        assert c['item']['id']==child['id'] and c['item']['claimed_by']==agents[1], c
        r=pcp_call('mute.queue.result',{'agent_id':agents[1],'task_id':child['id'],'result':'child done','status':'done'})
        assert r['item']['status']=='done', r
        # Role matching + rollback of a result + cancel.
        dsgn=pcp_call('mute.queue.enqueue',{'title':'Design the queue screen','role':'design'})['item']
        c=pcp_call('mute.queue.claim',{'agent_id':agents[0]})  # code agent
        assert c['claimed'] is False, c
        c=pcp_call('mute.queue.claim',{'agent_id':agents[1]})  # design agent
        assert c['item']['id']==dsgn['id'], c
        pcp_call('mute.queue.result',{'agent_id':agents[1],'task_id':dsgn['id'],'result':'screen done','status':'done'})
        rb=req('/api/pcp/queue/requeue',{'id':dsgn['id']})
        item=[q for q in rb['work']['queue'] if q['id']==dsgn['id']][0]
        assert item['status']=='queued' and item['result']=='', item  # rollback
        req('/api/pcp/queue/cancel',{'id':dsgn['id']})
        # Danger held by Zero, exact local approval queues it, then cancel.
        held=pcp_call('mute.queue.enqueue',{'title':'ادفع الآن'})['item']
        assert held['status']=='held', held
        ap=req('/api/pcp/queue/approve',{'id':held['id']})
        assert [q for q in ap['work']['queue'] if q['id']==held['id']][0]['status']=='queued', ap['note']
        req('/api/pcp/queue/cancel',{'id':held['id']})
        # Queue read scope + agents, and Swarm/graph distribution locally.
        snap=pcp_call('mute.tasks')
        work=snap['content']['tasks']['work']
        assert work['counts']['agents']==3 and work['counts']['done']>=5, work['counts']
        assert 'nodes' in snap['content']['tasks']['graph_summary'], snap['content']['tasks']
        before_q=len(work['queue'])
        dist2=req('/api/pcp/queue/distribute',{})
        assert len(dist2['work']['queue'])>before_q, dist2['note']
        assert any(q['graph_node']=='kernel' for q in dist2['work']['queue']), dist2['note']
        assert any(q['depends_on'] for q in dist2['work']['queue']), 'swarm deps carried into queue'
        pcp=req('/api/pcp')
        assert pcp['work']['counts']['agents']==3, pcp['work']['counts']
        assert any(a['tool']=='mute.queue.claim' for a in pcp['audit']), pcp['audit'][:3]
        assert worker['token'] not in json.dumps(pcp), 'worker token leaked'
        req('/api/pcp/revoke',{'id':link['id']})
        try:
            req(link['url_path']); raise SystemExit('PCP revoke failed')
        except Exception as e:
            assert 'revoked' in str(e) or '400' in str(e), e
        pcp=req('/api/pcp'); assert pcp['links'] and pcp['audit'], pcp
        assert link['token'] not in json.dumps(pcp), 'token leaked into PCP listing'
        print(json.dumps({'ok':True,'pcp_links':len(pcp['links']),'pcp_agents':pcp['work']['counts']['agents'],'pcp_queue':len(pcp['work']['queue']),'pcp_done':pcp['work']['counts']['done'],'channels':len(ch['channels']),'channel_messages':len(ch['messages']),'zero_route_acc':a['route'],'zero_baseline':ms['keyword_baseline_route_accuracy'],'zero_decide_us':ms['decide_us_avg'],'swarm_units':sm['units'],'swarm_teams':sm['teams_used'],'tasks':len(s['tasks']),'memory':len(s['memory']),'files':len(s['files']),'approvals':len(s['approvals']),'chat':len(s['chat'])},ensure_ascii=False))
    finally:
        p.terminate(); p.wait(timeout=5)
