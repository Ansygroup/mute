#!/usr/bin/env python3
"""Same synthetic graph-memory tasks: Python spawn vs HTTP endpoint."""
import json, os, signal, statistics, subprocess, sys, time, urllib.request
ROOT="/home/hatch/workspace/mute-local-complete"
FACTS="\n".join([f"Entity{i}|relates|Topic{i%7}" for i in range(60)]+["MutePhone|uses|ZeroCore","ZeroCore|learns|ArabicVoice"])
DOCS="\n---\n".join([f"Doc {i} Topic{i%7} | memory,graph\nSynthetic document {i} about Topic{i%7} Entity{i} battery wake screen memory retrieval context pack number {i}." for i in range(30)]+["Zero Phone Guide | phone,zero\nMutePhone uses ZeroCore for ArabicVoice wake battery and screen control on the phone."])
TASKS=[("MutePhone ZeroCore ArabicVoice","Zero Phone Guide"),("battery wake screen phone","Zero Phone Guide"),("Topic3 Entity10 memory retrieval","Doc 10"),("Topic5 document context pack","Doc 5"),("Entity21 Topic0 synthetic","Doc 21"),("graph memory retrieval context","Doc"),("ZeroCore learns ArabicVoice","Zero Phone Guide"),("Topic6 Entity27 battery","Doc 27"),("MutePhone screen control","Zero Phone Guide"),("Topic1 Entity15 document","Doc 15")]
def stats(xs): xs=sorted(xs); return {"n":len(xs),"p50_ms":round(statistics.median(xs),3),"p95_ms":round(xs[min(len(xs)-1,int(.95*len(xs)))],3),"max_ms":round(xs[-1],3)}
def post(port,payload):
 t=time.perf_counter(); req=urllib.request.Request(f"http://127.0.0.1:{port}/api/skills/graph-memory",data=json.dumps(payload).encode(),headers={"Content-Type":"application/json"})
 with urllib.request.urlopen(req,timeout=30) as r: d=json.load(r)
 return (time.perf_counter()-t)*1000,d
label,port,binary=sys.argv[1],int(sys.argv[2]),sys.argv[3]; reps=3; py=[]; http=[]; pok=hok=0
proc=subprocess.Popen([binary],cwd=ROOT,env=dict(os.environ,MUTE_PORT=str(port)),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
for _ in range(100):
 try: post(port,{"query":"warmup","facts":"A|b|C","documents":"","budget":4000}); break
 except Exception: time.sleep(.1)
for _ in range(reps):
 for q,exp in TASKS:
  t=time.perf_counter(); out=subprocess.run(["python3",f"{ROOT}/skills/zero_graph.py","graph-memory","--query",q,"--facts",FACTS,"--documents",DOCS,"--budget","4000"],capture_output=True,text=True,timeout=30); py.append((time.perf_counter()-t)*1000); d=json.loads(out.stdout); pok+=exp in json.dumps(d,ensure_ascii=False)
  ms,d=post(port,{"query":q,"facts":FACTS,"documents":DOCS,"budget":4000}); http.append(ms); hok+=exp in json.dumps(d,ensure_ascii=False)
proc.send_signal(signal.SIGTERM); proc.wait(timeout=5)
out={"label":label,"tasks":len(TASKS),"reps":reps,"synthetic":True,"python_spawn_graph_memory":{**stats(py),"correct":f"{pok}/{len(py)}"},"http_graph_memory":{**stats(http),"correct":f"{hok}/{len(http)}"}}
open(f"{ROOT}/zero-graph-memory-latency/{label}.json","w").write(json.dumps(out,ensure_ascii=False,indent=1)); print(json.dumps(out,ensure_ascii=False,indent=1))
