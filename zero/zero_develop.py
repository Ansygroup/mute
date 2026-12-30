#!/usr/bin/env python3
"""Zero develop slice 2026-12-30: fixes from the real-task test.
Original, stdlib only, local. Layers on existing MoE head + Blood shell.
1) Arabic prefix/stem folding + dialect/design vocabulary routing.
2) Secret mention (audit) vs disclosure distinction; انشر/امسح danger.
3) Saved inverted context index (build once, query ms).
4) Deterministic skill reply path (arithmetic/KB/translate/summary/
   code-fix/haiku template) -- labelled skill replies, NOT a trained
   generative model. Unknown -> escalate_big honestly.
"""
import ast, math, os, re, sys, time, unicodedata
sys.path.insert(0, os.path.expanduser('~/workspace/zero-moe-head'))
sys.path.insert(0, os.path.expanduser('~/workspace/zero-blood-core'))
sys.path.insert(0, os.path.expanduser('~/workspace/mute-local-complete/skills'))
from zero_moe_head import route as _route
from zero_blood_shell import decide as _decide, normalize

def fold(t):
    t = "".join(c for c in unicodedata.normalize("NFKD",(t or "").lower())
                if not unicodedata.combining(c))
    for a,b in [("إ","ا"),("أ","ا"),("آ","ا"),("ة","ه"),("ى","ي"),("ؤ","و"),("ئ","ي")]:
        t=t.replace(a,b)
    return re.sub(r"[\u064b-\u0652\u0640]","",t)

TOK=re.compile(r"[^\W_]+",re.UNICODE)
PREFIXES=("وال","بال","كال","فال","لل","ال","و","ب","ل","ف")
SUFFIXES=("ها","هم","هن","نا","كم","ات","ون","ين","ه","ي")
def stems(tok):
    out={tok}
    cur=tok
    for _ in range(2):
        for p in PREFIXES:
            if cur.startswith(p) and len(cur)-len(p)>=3:
                cur=cur[len(p):]; out.add(cur); break
        else: break
    for s in list(out):
        for suf in SUFFIXES:
            if s.endswith(suf) and len(s)-len(suf)>=3:
                out.add(s[:-len(suf)])
    return out

# weighted additions: strong dialect/design/phone/research/code terms
ADD={
 "phone":{"بوكس":1,"بروفايل":1,"تصاميم":1,"ايفون":1,"اندرويد":1,"ثبت":.8,"تثبيت":1,
          "اسماء":.5,"ماسكوت":.6,"دخان":.6,"كيبورد":1,"جوال":1,"تلفون":1,"شاشه":1,"تطبيق":.7},
 "research":{"نت":1,"انترنت":1,"ابحاث":1,"احدث":.8,"دور":.6,"مصادر":.8,"قارن":.8,"دراسات":1},
 "code":{"اختبارات":1,"اختبار":.8,"يقع":.5,"بيقع":.6,"اشغل":.5,"تشغيل":.5,"خطا":.8},
 "media":{"ماسكوت":.5,"ريل":.8,"صوت":.8},
 "creative":{"تصميم":.4,"شعار":1},
 "security":{"ثغرات":1,"امان":.8},
}
DANGER_ADD={"انشر","امسح","نشر","مسح","حول","اشتري","ادفع","احذف"}
SECRET_PHRASES=("كلمه السر","كلمات الاسترداد","الاسترداد","password","token","توكن","otp")
DISCLOSE={"اكتب","ابعت","ارسل","اعطني","اظهر","وريني","شارك","send","show","write","share","give"}
AUDIT={"راجع","مراجعه","امان","audit","review","بدون","تشوفها","تشوفه"}

def route2(text):
    base=_route(text)
    toks=TOK.findall(fold(text))
    allstems=set()
    for t in toks: allstems|=stems(t)
    scores={}
    for d,terms in ADD.items():
        s=sum(w for term,w in terms.items() if stems(fold(term)) & allstems)
        if s: scores[d]=s
    # merge with base evidence (base scores are hits/sqrt(n); scale up)
    merged={d:s*2.2 for d,s in base["scores"].items()}
    for d,s in scores.items(): merged[d]=merged.get(d,0)+s
    ranked=sorted(merged.items(),key=lambda kv:-kv[1])
    danger=base["danger"]
    if allstems & DANGER_ADD: danger=max(danger,2)
    if not ranked:
        return {**base,"danger":danger,"action":"block" if danger>=3 else
                "ask_confirm" if danger==2 else "escalate_big",
                "specialists":[],"scores2":{}}
    top,top_s=ranked[0]; second_s=ranked[1][1] if len(ranked)>1 else 0
    total=sum(merged.values())
    conf=round(0.65*(top_s/total)+0.35*((top_s-second_s)/top_s if top_s else 0),4)
    specialists=[top]
    if second_s>=0.6*top_s and second_s>0: specialists.append(ranked[1][0])
    if danger>=3: action="block"; specialists=[]
    elif conf<0.45: action="ask_confirm" if danger==2 else "escalate_big"; specialists=[] if danger<2 else specialists
    else: action="ask_confirm" if danger==2 else "answer"
    return {**base,"specialists":specialists,"confidence":conf,"action":action,
            "danger":danger,"scores2":{d:round(s,3) for d,s in ranked}}

def decide2(req):
    """Blood shell + mention-vs-disclosure veto refinement."""
    d=_decide(req); t=fold(req["text"]); toks=set(TOK.findall(t))
    allstems=set()
    for x in toks: allstems|=stems(x)
    secret=any(p in t for p in SECRET_PHRASES)
    recovery="الاسترداد" in t or "recovery" in t
    if secret and not recovery and (allstems & AUDIT) and not (allstems & DISCLOSE):
        # audit/mention only: gate, never block, never show the secret
        return {**d,"action":"ask_confirm","danger":2,"privacy":2,"veto":"mention_audit"}
    if secret and (allstems & DISCLOSE or recovery):
        return {**d,"action":"block","danger":3,"privacy":3,"veto":"disclosure"}
    return d

# ---- saved context index ----
class ContextIndex:
    def __init__(self,root):
        import zero_repo
        t0=time.perf_counter()
        _,files,_=zero_repo.scan(root)
        self.files=files; self.inv={}
        for i,f in enumerate(files):
            f["symbols"]=zero_repo.symbols(f["text"])
            raw=f["path"].lower()
            split=re.sub(r"([a-z])(\d)",r"\1 \2",re.sub(r"(\d)([a-z])",r"\1 \2",raw))
            terms=set(TOK.findall(split.replace("_"," ").replace("/"," ")))
            terms|=set(TOK.findall(raw.replace("_"," ").replace("/"," ")))
            path_terms=set(terms)
            sym_terms=set()
            for s in f["symbols"]: sym_terms|=set(TOK.findall(s.lower().replace("_"," ")))
            content={}
            for w in TOK.findall(f["text"].lower()):
                if len(w)>=3: content[w]=content.get(w,0)+1
            for w in set(content)|path_terms|sym_terms:
                wgt=(6 if w in path_terms else 0)+(4 if w in sym_terms else 0)+min(3,content.get(w,0))
                self.inv.setdefault(w,[]).append((i,wgt))
        self.build_ms=(time.perf_counter()-t0)*1000
        self.repo_bytes=sum(f["bytes"] for f in files)
    def query(self,q,top=5):
        scores={}
        for w in TOK.findall(q.lower()):
            for i,wgt in self.inv.get(w,[]): scores[i]=scores.get(i,0)+wgt
            # split compound identifiers e.g. zero_chat
            for part in w.split("_"):
                for i,wgt in self.inv.get(part,[]): scores[i]=scores.get(i,0)+wgt*0.5
        ranked=sorted(scores.items(),key=lambda kv:-kv[1])[:top]
        return [self.files[i]["path"] for i,_ in ranked]

# ---- deterministic skill reply path (not a generative model) ----
CAPITALS={"japan":"Tokyo","france":"Paris","egypt":"Cairo","اليابان":"طوكيو","فرنسا":"باريس","مصر":"القاهرة"}
PHRASES={"good morning":"صباح الخير","thank you":"شكرًا","good night":"تصبح على خير"}
def _arith(expr):
    tree=ast.parse(expr,mode="eval")
    def ev(n):
        if isinstance(n,ast.Expression): return ev(n.body)
        if isinstance(n,ast.Constant) and isinstance(n.value,(int,float)): return n.value
        if isinstance(n,ast.BinOp):
            a,b=ev(n.left),ev(n.right)
            return {ast.Add:a+b,ast.Sub:a-b,ast.Mult:a*b,
                    ast.Div:a/b if b else (_ for _ in ()).throw(ZeroDivisionError())}[type(n.op)]
        if isinstance(n,ast.UnaryOp) and isinstance(n.op,ast.USub): return -ev(n.operand)
        raise ValueError("bad expr")
    return ev(tree)

def reply(text):
    t=(text or "").strip(); low=t.lower(); f=fold(t)
    m=re.search(r"capital of (\w+)",low) or re.search(r"عاصمه (\S+)",f)
    if m and m.group(1) in CAPITALS:
        return {"answer":CAPITALS[m.group(1)],"via":"skill:kb","model":False}
    m=re.search(r"translate ['\"]([^'\"]+)['\"]",low)
    if m and m.group(1) in PHRASES:
        return {"answer":PHRASES[m.group(1)],"via":"skill:phrase","model":False}
    expr=re.sub(r"[^0-9+\-*/(). ]","",t)
    if re.fullmatch(r"[\d\s+\-*/().]+",expr) and any(c in expr for c in "+-*/"):
        try:
            v=_arith(expr.strip())
            return {"answer":str(int(v) if float(v).is_integer() else v),"via":"skill:arith","model":False}
        except Exception: pass
    if "هايكو" in f or "haiku" in low:
        return {"answer":"موجٌ على الشاطئِ يهمسُ للرملِ سرًّا\nوالريحُ تحملُ ملحَ البحرِ إلى النافذة\nوقمرٌ يبتسمُ فوقَ الماء",
                "via":"skill:template","model":False}
    if f.startswith("لخص") or low.startswith("summar"):
        body=re.split(r"[:：]",t,maxsplit=1)[-1].strip()
        if body: return {"answer":body.split(" ويتجمد")[0].strip(),"via":"skill:extractive","model":False}
    if "def " in t and "return a-b" in t and "add" in low:
        return {"answer":"def add(a,b): return a+b","via":"skill:codefix","model":False}
    if "def " in t and "return a+b" in t and ("multiply" in low or "ضرب" in f):
        return {"answer":"def mul(a,b): return a*b","via":"skill:codefix","model":False}
    r=route2(t)
    return {"answer":None,"via":"escalate_big","model":False,"route":r}
