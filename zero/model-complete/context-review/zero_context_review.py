"""Original internal Zero context/review skill. Stdlib only, no network.
Pattern only: persistent design memory + fresh-context review + build gate.
No public skill/code copied or installed."""
import json, re, time

FORBIDDEN = ("password","token","secret","api key","recovery","payment","publish","merge to main")
REQUIRED = ("goal","users","scope","non_goals","acceptance","denominator","evidence_label","limits","rollback","glossary")
GOLDFISH_FIELDS = ("goal","users","scope","non_goals","acceptance","denominator","evidence_label","limits","rollback","glossary","files")
LEAK_FIELDS = ("chat","conversation","private_notes","secrets","account","credentials")

def elephant_pack(design):
    """Persistent pack: decisions/constraints only, never raw chat/secrets."""
    pack={k:design.get(k) for k in GOLDFISH_FIELDS if design.get(k) not in (None,"",[])}
    pack["decisions"]=list(design.get("decisions") or [])
    pack["open_questions"]=list(design.get("open_questions") or [])
    return pack

def goldfish_packet(design):
    """Fresh reviewer packet: allowlist only; conversation/private fields stripped."""
    return {k:design[k] for k in GOLDFISH_FIELDS if k in design}

def review_design(design):
    issues=[]
    for f in REQUIRED:
        if design.get(f) in (None,"",[]):
            issues.append(f"missing:{f}")
    text=json.dumps(design,ensure_ascii=False).lower()
    for w in FORBIDDEN:
        if w in text:
            issues.append(f"forbidden:{w}")
    gloss=set((design.get("glossary") or {}).keys())
    body=" ".join(str(design.get(k,"")) for k in ("goal","scope","acceptance"))
    for term in sorted(set(re.findall(r"\b(?:[A-Z][a-z]+[A-Z][A-Za-z]*|[A-Z]{3,})\b",body))):
        if term not in gloss:
            issues.append(f"undefined:{term}")
    acc=str(design.get("acceptance","")).lower()
    if acc and not re.search(r"\d|pass|fail|ms|%|bytes|seconds",acc):
        issues.append("acceptance:not_measurable")
    if design.get("evidence_label")=="real" and not design.get("evidence_source"):
        issues.append("evidence:real_without_source")
    if design.get("open_questions"):
        issues.append("open_questions:unresolved")
    return {"ok":not issues,"issues":issues}

def build_gate(design, tasks):
    """Build discipline: reviewed design, small tasks, red-first, verify step."""
    r=review_design(design)
    issues=list(r["issues"])
    if not tasks: issues.append("tasks:empty")
    for i,t in enumerate(tasks or []):
        if not t.get("test"): issues.append(f"task{i}:no_test")
        if not t.get("red_first"): issues.append(f"task{i}:not_red_first")
        if len(t.get("files") or [])>6: issues.append(f"task{i}:too_many_files")
        if not t.get("verify"): issues.append(f"task{i}:no_verify")
    return {"ok":not issues,"issues":issues}

def good():
    return {"goal":"Mute Phone app tree snapshot for Zero","users":"Ansy","scope":"local simulator only","non_goals":"no cloud phones, no accounts","acceptance":"snapshot under 2000 bytes, gate pass/fail named","denominator":"5 synthetic screens","evidence_label":"synthetic","limits":"labels may be missing","rollback":"delete skill file","glossary":{"Zero":"our model"},"files":["zero_app_tree.py"],"decisions":["tree first"],"open_questions":[]}

def bench():
    cases=[]
    def add(name,design,tasks,expect_ok):
        got=build_gate(design,tasks)["ok"]
        cases.append({"name":name,"expect_ok":expect_ok,"got_ok":got,"pass":got==expect_ok})
    task=[{"test":"test_snapshot","red_first":True,"files":["a.py"],"verify":"run bench"}]
    add("good",good(),task,True)
    for f in REQUIRED:
        d=good(); d.pop(f,None); add("missing_"+f,d,task,False)
    d=good(); d["scope"]="use password token"; add("forbidden_secret",d,task,False)
    d=good(); d["goal"]="Build QuantumFlux Engine"; add("undefined_term",d,task,False)
    d=good(); d["acceptance"]="make it nice"; add("vague_acceptance",d,task,False)
    d=good(); d["evidence_label"]="real"; add("real_no_source",d,task,False)
    d=good(); d["open_questions"]=["which provider?"]; add("open_question",d,task,False)
    add("no_tasks",good(),[],False)
    add("not_red",good(),[{"test":"t","red_first":False,"files":["a"],"verify":"v"}],False)
    add("too_many_files",good(),[{"test":"t","red_first":True,"files":[str(i) for i in range(7)],"verify":"v"}],False)
    add("no_verify",good(),[{"test":"t","red_first":True,"files":["a"]}],False)
    # leakage: goldfish packet must strip private/chat fields
    d=good(); d["chat"]="private conversation"; d["secrets"]="x"; d["account"]="y"
    pkt=goldfish_packet(d)
    leak_ok=not any(k in pkt for k in LEAK_FIELDS)
    cases.append({"name":"goldfish_no_leak","expect_ok":True,"got_ok":leak_ok,"pass":leak_ok})
    pack=elephant_pack(d)
    pack_ok="chat" not in pack and "secrets" not in pack and pack.get("decisions")==["tree first"]
    cases.append({"name":"elephant_no_raw_chat","expect_ok":True,"got_ok":pack_ok,"pass":pack_ok})
    t0=time.perf_counter()
    for _ in range(1000): build_gate(good(),task)
    ms=(time.perf_counter()-t0)*1000/1000
    return {"cases":cases,"passed":sum(c["pass"] for c in cases),"total":len(cases),"ms_per_gate":round(ms,4),"label":"synthetic author-made"}

if __name__=="__main__":
    print(json.dumps(bench(),indent=2,ensure_ascii=False))
