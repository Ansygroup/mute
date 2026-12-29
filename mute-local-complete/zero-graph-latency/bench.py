#!/usr/bin/env python3
"""Before/after: zero_graph route latency, same synthetic tasks.
A=python sidecar spawn per route; B=HTTP graph-route; C=HTTP chat.
Stand-in/synthetic only, loopback temp port, no secrets."""
import json, statistics, subprocess, sys, time, urllib.request, os, signal
ROOT=os.path.expanduser("~/workspace/mute-local-complete")
TASKS=[("debug python function bug repository","code"),
("صلح خطأ الكود في الدالة","code"),
("security audit vulnerability password leak","security"),
("فيديو صورة صوت تفريغ مقطع","media"),
("game level player physics quest","game"),
("research paper benchmark evidence experiment","research"),
("design logo poster story brand","creative"),
("phone screen tap notification battery","phone"),
("csv spreadsheet chart statistics dataset","data"),
("explain summarise translate idea","core")]
def stats(xs): xs=sorted(xs); return {"n":len(xs),"p50_ms":round(statistics.median(xs),3),
 "p95_ms":round(xs[int(.95*(len(xs)-1))],3),"max_ms":round(xs[-1],3)}
def post(port,path,obj):
 t0=time.perf_counter(); req=urllib.request.Request(f"http://127.0.0.1:{port}{path}",
  data=json.dumps(obj).encode(),headers={"content-type":"application/json"})
 with urllib.request.urlopen(req,timeout=30) as r: body=r.read().decode()
 return (time.perf_counter()-t0)*1000,json.loads(body)
def main():
 label=sys.argv[1]; port=int(sys.argv[2]); binary=sys.argv[3]; reps=int(sys.argv[4]) if len(sys.argv)>4 else 3
 # A spawn
 a=[]; aok=0
 for _ in range(reps):
  for q,exp in TASKS:
   t0=time.perf_counter()
   out=subprocess.run(["python3",f"{ROOT}/skills/zero_graph.py","graph-route","--query",q,
     "--device","phone","--downloaded","core","--facts","","--documents","","--source","none"],
     capture_output=True,text=True,timeout=30)
   a.append((time.perf_counter()-t0)*1000)
   aok+= json.loads(out.stdout).get("primary")==exp
 env=dict(os.environ,MUTE_PORT=str(port))
 proc=subprocess.Popen([binary],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  for _ in range(100):
   try: post(port,"/api/skills/graph-route",{"query":"warmup code","source":"none"}); break
   except Exception: time.sleep(.1)
  b=[];bok=0;c=[];cok=0;chat_route=0
  for r in range(reps):
   for i,(q,exp) in enumerate(TASKS):
    ms,d=post(port,"/api/skills/graph-route",{"query":q,"source":"none"});b.append(ms);bok+=d.get("primary")==exp
    ms,d=post(port,"/api/message",{"text":f"{q} variant{r}-{i}"});c.append(ms)
    gr=(d.get("zero") or {}).get("graph_route") or {}
    chat_route+= bool(gr); cok+= gr.get("primary")==exp
 finally:
  proc.send_signal(signal.SIGTERM); proc.wait(timeout=5)
 out={"label":label,"tasks":len(TASKS),"reps":reps,"synthetic":True,
  "python_spawn_route":{**stats(a),"correct":f"{aok}/{len(a)}"},
  "http_graph_route":{**stats(b),"correct":f"{bok}/{len(b)}"},
  "http_chat":{**stats(c),"graph_route_present":f"{chat_route}/{len(c)}","graph_route_correct":f"{cok}/{len(c)}"}}
 print(json.dumps(out,ensure_ascii=False,indent=1))
 open(f"{ROOT}/zero-graph-latency/{label}.json","w").write(json.dumps(out,ensure_ascii=False,indent=1))
main()
