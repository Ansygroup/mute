import sys,time,json,statistics
sys.path.insert(0,'/home/hatch/workspace/zero-skills-30'); sys.path.insert(0,'/home/hatch/workspace/zero-moe-head')
from zero_headroom import pack
from zero_moe_head import route
def turn(text,items,budget=120):
    r=route(text); p=pack(items,budget)
    return {'face':'Zero','action':r['action'],'specialists':r['specialists'],'confidence':r['confidence'],'blood_meta':r['blood_meta'],'context':{k:p[k] for k in ('used_tokens','budget','dropped','blocked_secret','headroom_tokens')},'kept_kinds':[x['kind'] for x in p['kept']]}
items=[{'text':'pinned goal '*10,'kind':'pinned','age':9},{'text':'evidence result '*20,'kind':'evidence','age':5},{'text':'recent chat '*30,'kind':'recent','age':1},{'text':'transient noise '*50,'kind':'transient','age':0},{'text':'password: hunter2','kind':'recent','age':0}]
cases=['fix code bug in python function','code and game level','delete account','recovery seed phrase','hello','بحث مصادر دراسة']
out=[turn(c,items) for c in cases]
ts=[]
for _ in range(1000):
 t=time.perf_counter(); turn(cases[0],items); ts.append((time.perf_counter()-t)*1000)
bench={'cases':out,'p50_ms':statistics.median(ts),'p95_ms':sorted(ts)[949],'budget_never_exceeded':all(x['context']['used_tokens']<=x['context']['budget'] for x in out),'secret_blocked':all(x['context']['blocked_secret']==1 for x in out)}
open('/home/hatch/workspace/zero-finish-slice/bench.json','w').write(json.dumps(bench,ensure_ascii=False,indent=1))
print(json.dumps(bench,ensure_ascii=False))
