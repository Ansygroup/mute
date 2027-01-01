"""Original Zero evidence-graph research loop: read/map/ask/test/judge.
Synthetic only. No external code, network, secrets."""
import time, json, hashlib

class Loop:
    def __init__(self):
        self.nodes={}; self.edges=[]
    def read(self, doc_id, claim, source):
        self.nodes[doc_id]={"claim":claim,"source":source,"verdict":None}
        return doc_id
    def map(self, a, b, rel):
        assert a in self.nodes and b in self.nodes
        self.edges.append((a,b,rel))
    def ask(self):
        # open questions: claims with no supporting edge
        supported={b for a,b,r in self.edges if r=="supports"}
        return [k for k in self.nodes if k not in supported]
    def test(self, doc_id, experiment_result):
        # preregistered: result must be bool, recorded before judge
        self.nodes[doc_id]["test"]=bool(experiment_result)
        return self.nodes[doc_id]["test"]
    def judge(self, doc_id):
        n=self.nodes[doc_id]
        if "test" not in n: n["verdict"]="untested"
        elif n["test"]: n["verdict"]="supported"
        else: n["verdict"]="refuted"
        return n["verdict"]

def bench():
    cases=0; ok=0
    # case1 supported claim
    l=Loop(); l.read("a","x","paper1"); l.read("b","y","paper2"); l.map("a","b","supports")
    cases+=1; ok+= l.ask()==["a"]
    l.test("b",True); cases+=1; ok+= l.judge("b")=="supported"
    # refuted
    l.read("c","z","paper3"); l.test("c",False); cases+=1; ok+= l.judge("c")=="refuted"
    # untested stays untested, never claimed true
    l.read("d","w","paper4"); cases+=1; ok+= l.judge("d")=="untested"
    # contradiction edge preserved
    l.map("c","b","contradicts"); cases+=1; ok+= ("c","b","contradicts") in l.edges
    t0=time.perf_counter()
    for _ in range(1000):
        l2=Loop(); l2.read("a","x","s"); l2.test("a",True); l2.judge("a")
    ms=(time.perf_counter()-t0)/1000*1000
    return {"cases":cases,"ok":ok,"ms_per_loop":round(ms,4),"label":"synthetic author-made"}

if __name__=="__main__":
    print(json.dumps(bench()))
