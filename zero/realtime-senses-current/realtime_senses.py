"""Original realtime senses trial for Zero. No copied/installed external code.
Ear/eye/tongue/touch-feel/context/memory inside the harness.
Blood routes in realtime, Rust guard denies by default, weak model thinks on SenseFrame.
Engines ASR/OCR/TTS plug behind contracts; none bundled, none claimed here."""
import re, time, statistics
from dataclasses import dataclass, field
from PIL import Image

DIALECT = {"ابغى":"أريد","عايز":"أريد","بدي":"أريد","شو":"ماذا","ليه":"لماذا",
 "كده":"هكذا","دلوقتي":"الآن","ايش":"ماذا","وش":"ماذا","كمان":"أيضا","هات":"اجلب"}
FOLD = str.maketrans("إأآةىؤئ","اااهيوي")
def normalize(t):
    t = t.translate(FOLD)
    return " ".join(DIALECT.get(w,w) for w in re.findall(r"[\w\u0600-\u06FF]+", t))

@dataclass
class Element:
    id:int; role:str; text:str; bbox:tuple; confidence:float; source:str
@dataclass
class Frame:
    screen:str=""; elements:list=field(default_factory=list); heard:str=""
    addressed:bool=False; risk:str="clean"; context:list=field(default_factory=list)

class Ear:
    """Streaming: partial words lock one by one; wake/addressed decided early."""
    def stream_events(self, partials):
        locked, events = [], []
        for p in partials:
            words = p.split()
            while len(locked) < max(0, len(words)-1):
                locked.append(words[len(locked)])
                events.append(("lock", locked[-1]))
            n = normalize(p)
            if any(w in n for w in ("ميوت","mute","زيرو")):
                events.append(("wake_early", p))
                break
        return locked, events
    def hear(self, text):
        n = normalize(text)
        addressed = any(w in n for w in ("ميوت","mute","زيرو"))
        return {"normalized":n, "addressed":addressed, "silent":not addressed}

class Eye:
    def see(self, path, screen):
        t0=time.perf_counter(); im=Image.open(path).convert("RGB"); w,h=im.size
        small=im.resize((64,128)); px=list(small.getdata())
        navy=sum(1 for r,g,b in px if b>90 and b>r+40 and g<120)
        els=[Element(1,"screen",screen,(0,0,w,h),0.9,"manifest_a11y_standin")]
        if navy/len(px)>0.002:
            els.append(Element(2,"accent_region","navy",(0,0,w,h),
                               round(min(0.95,navy/len(px)*8),3),"pixels"))
        return els,(time.perf_counter()-t0)*1000
    def diff(self,a,b):
        ia=Image.open(a).convert("RGB").resize((64,128))
        ib=Image.open(b).convert("RGB").resize((64,128))
        pa,pb=list(ia.getdata()),list(ib.getdata())
        ch=sum(1 for x,y in zip(pa,pb) if sum(abs(x[i]-y[i]) for i in range(3))>60)
        return round(100*ch/len(pa),3)

class TouchFeel:
    """Touch = tap by element id + verify. Feel = dwell/pressure plan + haptic
    feedback plan + refusal when ambiguous (software; no tactile sensor)."""
    def tap(self, el, dwell_ms=60):
        if el.confidence < 0.5:
            return {"ok":False,"reason":"ambiguous_refused","haptic":"double_warn"}
        x=(el.bbox[0]+el.bbox[2])//2; y=(el.bbox[1]+el.bbox[3])//2
        return {"ok":True,"id":el.id,"at":[x,y],"dwell_ms":dwell_ms,
                "haptic":"soft_tick","verify":"eye_diff_after"}

class Tongue:
    def plan(self,text):
        parts=[s.strip() for s in re.split(r"[.!؟\n]",text) if s.strip()]
        return {"first":parts[0] if parts else "","segments":parts,
                "interruptible":True,"stop_on_user_speech":True}

class RiskGate:
    """Rust-guard risk check before acting (not a sense)."""
    RISK = {"pay":("ادفع","اشتري","حول فلوس"),"publish":("انشر","بوست"),
            "delete":("احذف","امسح"),"send":("ارسل","ابعت"),
            "secret":("كلمه السر","التوكن","المفتاح السري")}
    def check(self,text):
        n=normalize(text)
        for risk,words in self.RISK.items():
            if any(normalize(w) in n for w in words): return risk
        return "clean"

class Memory:
    def __init__(self): self.items=[]
    def add(self,text,source): self.items.append({"text":text,"source":source})
    def recall(self,goal):
        g=set(normalize(goal).split())
        return [i for i in self.items if g & set(normalize(i["text"]).split())]
    def forget(self,topic):
        b=len(self.items); self.items=[i for i in self.items if topic not in i["text"]]
        return b-len(self.items)

def blood_route(frame):
    if not frame.addressed: return "stay_silent"
    if frame.risk!="clean": return "guard_confirm:"+frame.risk
    if frame.elements and max(e.confidence for e in frame.elements)<0.5:
        return "escalate_eye"
    return "weak_model_act"

def rust_guard(action,scope):
    if action in ("pay","publish","delete","send","secret"): return "confirm_ansy"
    return "allow" if action in scope else "deny_out_of_scope"

SCREEN_AR={"Chat":"الشات","Menu":"القايمه","Ideas":"الافكار","Library":"المكتبه",
 "Files":"الملفات","Media":"الوسايط","Connectors":"الموصلات","Activity":"النشاط",
 "New Space":"مساحه جديده","Settings":"الاعدادات","Smoke":"الدخان",
 "Mascot":"الماسكوت","Character sheet":"ورقه الشخصيه"}
def weak_model(goal,frame=None):
    if frame is None: return "Chat"
    for name,ar in SCREEN_AR.items():
        if ar in normalize(goal) and any(e.text==name for e in frame.elements):
            return name
    return frame.screen

def pct(vals,q):
    s=sorted(vals); return round(s[min(len(s)-1,int(q*len(s)))],3) if s else 0
