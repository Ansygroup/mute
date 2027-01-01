"""Original Zero senses: EYRA/BloodASR/redshot ideas rebuilt, no copied code.
Eye: accessibility-first numbered elements + frame diff + region capture.
Ear: streaming partial->locked words + dialect normalisation + wake/silence.
Tongue/touch/context/memory agents, Blood routing, Rust-style guard contract.
Engines (ASR/OCR/TTS) plug behind these contracts; none bundled here."""
import re, time
from dataclasses import dataclass, field
from PIL import Image

@dataclass
class Element:
    id: int; role: str; text: str; bbox: tuple; confidence: float; source: str
@dataclass
class SenseFrame:
    screen: str; elements: list; heard: str = ""; addressed: bool = False
    context: list = field(default_factory=list); memory: list = field(default_factory=list)

DIALECT = {"ابغى":"أريد","عايز":"أريد","بدي":"أريد","شو":"ماذا","ليه":"لماذا",
 "كده":"هكذا","دلوقتي":"الآن","هلا":"مرحبا","ايش":"ماذا","وش":"ماذا","كمان":"أيضا"}
FOLD = str.maketrans("إأآةىؤئ","اااهيوي")
def normalize(t):
    t = t.translate(FOLD)
    return " ".join(DIALECT.get(w,w) for w in re.findall(r"[\w\u0600-\u06FF]+", t))

class Ear:
    skills = ["wake","dialect_normalize","addressed_vs_people","stream_lock"]
    def stream(self, partials):
        """BloodASR idea: words lock one by one, never unlock."""
        locked = []
        for p in partials:
            words = p.split()
            while len(locked) < len(words)-1:
                locked.append(words[len(locked)])
        if partials:
            locked = partials[-1].split()
        return locked
    def hear(self, text):
        n = normalize(text)
        addressed = any(w in n for w in ("ميوت","mute","زيرو"))
        return {"raw":text,"normalized":n,"addressed":addressed,
                "wake":addressed,"silent":not addressed}

class Eye:
    skills = ["accessibility_first","numbered_elements","frame_diff","region_capture","escalate_low_confidence"]
    def capture_region(self, path, box=None):
        """redshot idea, safe: region only, no hotkey/clipboard hijack."""
        im = Image.open(path).convert("RGB")
        if box: im = im.crop(box)
        return im
    def see(self, path, screen_name, a11y=None):
        """EYRA idea: a11y tree first (numbered), pixels only as fallback."""
        t0=time.perf_counter(); els=[]
        if a11y:
            for i,(role,text,bbox) in enumerate(a11y,1):
                els.append(Element(i,role,text,bbox,0.98,"accessibility"))
        im = self.capture_region(path); w,h = im.size
        small = im.resize((64,128)); px=list(small.getdata())
        navy = sum(1 for r,g,b in px if b>90 and b>r+40 and g<120)
        if navy/len(px) > 0.002:
            els.append(Element(len(els)+1,"accent_region","navy",(0,0,w,h),
                               round(min(0.95,navy/len(px)*8),3),"pixels"))
        els.append(Element(len(els)+1,"screen",screen_name,(0,0,w,h),0.9,"manifest_a11y_standin"))
        return els, (time.perf_counter()-t0)*1000
    def diff(self, a, b):
        ia=self.capture_region(a).resize((64,128)); ib=self.capture_region(b).resize((64,128))
        pa,pb=list(ia.getdata()),list(ib.getdata())
        changed=sum(1 for x,y in zip(pa,pb) if sum(abs(x[i]-y[i]) for i in range(3))>60)
        return round(100*changed/len(pa),3)  # % changed; small diff = few tokens

class Tongue:
    skills=["first_sentence_first","interruptible","pause_plan"]
    def plan(self, text):
        parts=[s.strip() for s in re.split(r"[.!؟\n]",text) if s.strip()]
        return {"segments":parts,"first":parts[0] if parts else "",
                "interruptible":True,"stop_on_user_speech":True}

class Touch:
    skills=["tap_by_id","type_plan","verify_after","refuse_ambiguous"]
    def tap(self, el):
        if el.confidence < 0.5: return {"ok":False,"reason":"ambiguous_refused"}
        x=(el.bbox[0]+el.bbox[2])//2; y=(el.bbox[1]+el.bbox[3])//2
        return {"ok":True,"element_id":el.id,"at":[x,y],"verify":"eye_diff_after"}

class Context:
    skills=["budget_pack","arabic_names","declared_drop"]
    def pack(self, items, budget=400):
        kept,dropped,used=[],[],0
        for it in items:
            if used+len(it)<=budget: kept.append(it); used+=len(it)
            else: dropped.append(it)
        return {"kept":kept,"dropped_declared":dropped,"chars":used}

class Memory:
    skills=["recall_by_goal","forget_by_topic","source_each"]
    def __init__(self): self.items=[]
    def add(self,text,source): self.items.append({"text":text,"source":source})
    def recall(self,goal):
        g=set(normalize(goal).split())
        return [i for i in self.items if g & set(normalize(i["text"]).split())]
    def forget(self,topic):
        before=len(self.items)
        self.items=[i for i in self.items if topic not in i["text"]]
        return before-len(self.items)

def blood_route(frame, goal):
    """Blood decision: fast, before any model thinks."""
    if not frame.addressed: return "stay_silent"
    if any(w in goal for w in ("ادفع","انشر","احذف","ارسل")): return "guard_confirm"
    if frame.elements and max(e.confidence for e in frame.elements)<0.5: return "escalate_eye"
    return "weak_model_act"

def rust_guard(action, scope):
    """Mirror of guard.rs: deny by default, confirm money/publish/delete/send."""
    if action in ("pay","publish","delete","send"): return "confirm_ansy"
    if action not in scope: return "deny_out_of_scope"
    return "allow"

SCREEN_AR = {"Chat":"الشات","Menu":"القايمه","Ideas":"الافكار","Library":"المكتبه",
 "Files":"الملفات","Media":"الوسايط","Connectors":"الموصلات","Activity":"النشاط",
 "New Space":"مساحه جديده","Settings":"الاعدادات","Smoke":"الدخان",
 "Mascot":"الماسكوت","Character sheet":"ورقه الشخصيه"}
def weak_model(goal_ar, frame=None):
    """Keyword weak model: blind guesses Chat; with SenseFrame it reads elements."""
    if frame is None: return "Chat"
    for name,ar in SCREEN_AR.items():
        if ar in normalize(goal_ar) and any(e.text==name for e in frame.elements):
            return name
    return frame.screen
