"""Original Zero ear engine (contract layer). No copied/installed external code.
VAD gate + dialect normalization + addressed-vs-people speech + streaming lock.
ASR weights plug behind transcribe() later; none bundled, none claimed.
Blood routes the frame; Rust guard (ear_guard.rs) owns confirm/deny."""
import re, math

# Dialect -> canonical. Lookup happens BEFORE letter folding so ابغى matches.
DIALECT = {
 "ابغى":"أريد","ابغي":"أريد","أبغى":"أريد","بغيت":"أريد","عايز":"أريد","عاوز":"أريد",
 "بدي":"أريد","ودي":"أريد","نفسي":"أريد","ابي":"أريد","ابا":"أريد",
 "شو":"ماذا","ايش":"ماذا","وش":"ماذا","شنو":"ماذا","ازاي":"كيف","كيفاش":"كيف",
 "ليه":"لماذا","ليش":"لماذا","علاش":"لماذا","كده":"هكذا","هيك":"هكذا",
 "دلوقتي":"الآن","هلق":"الآن","الحين":"الآن","دابا":"الآن","كمان":"أيضا","برضو":"أيضا",
 "هات":"اجلب","جيب":"اجلب","روح":"اذهب","امشي":"اذهب","تعال":"تعال",
 "خلاص":"انتهى","تمام":"حسنا","طيب":"حسنا","ماشي":"حسنا","زين":"جيد","كويس":"جيد",
 "خرا":"سيئ","بسرعه":"بسرعة","على طول":"فورا","شويه":"قليلا","كتير":"كثيرا",
}
FOLD = str.maketrans("إأآةىؤئ","اااهيوي")
_DIALECT_RE = re.compile(r"(?<!\w)(" + "|".join(
    re.escape(k) for k in sorted(DIALECT, key=len, reverse=True)) + r")(?!\w)")
def normalize(text):
    text = text.lower()
    text = _DIALECT_RE.sub(lambda m: DIALECT[m.group(0)], text)
    text = text.translate(FOLD)
    return " ".join(re.findall(r"[\w\u0600-\u06FF]+", text))

WAKE = ("ميوت","mute","زيرو","zero")
MENTION = ("كلمت","سمعت عن","قال","قالت","امبارح","امس","يتكلم عن","تكلم عن",
           "talked to","heard about","said","yesterday")
VOCATIVE = ("يا","hey","hi","hello","اسمع","اسمعني","افتح","شغل","اعمل","سوي",
            "open","start","play","do","make","show","وريني","قولي","رد")

class Vad:
    """Energy+ZCR voice gate with hysteresis and hangover. 16kHz mono float."""
    def __init__(self, frame_ms=10, onset_db=-38.0, offset_db=-52.0,
                 confirm_ms=100, hangover_ms=300):
        self.frame = int(16000*frame_ms/1000); self.onset=onset_db; self.offset=offset_db
        self.confirm=int(confirm_ms/frame_ms); self.hang=int(hangover_ms/frame_ms)
    def segments(self, samples):
        segs=[]; active=False; run=0; quiet=0; start=0
        for i in range(0, len(samples)-self.frame+1, self.frame):
            fr=samples[i:i+self.frame]
            rms=math.sqrt(sum(x*x for x in fr)/len(fr)) or 1e-9
            db=20*math.log10(rms)
            zcr=sum(1 for a,b in zip(fr,fr[1:]) if (a<0)!=(b<0))/len(fr)
            voiced = db>self.onset and zcr<0.35
            t_ms=i*1000//16000
            if not active:
                run = run+1 if voiced else 0
                if run>=self.confirm//10+1:
                    active=True; start=t_ms-self.confirm; quiet=0
            else:
                if db<self.offset or zcr>=0.45:
                    quiet+=1
                    if quiet>=self.hang//10+1:
                        segs.append({"core_start_ms":max(0,start),"core_end_ms":t_ms-self.hang})
                        active=False; run=0
                else: quiet=0
        if active: segs.append({"core_start_ms":max(0,start),
                                "core_end_ms":len(samples)*1000//16000})
        return segs

class Ear:
    def hear(self, text):
        n=normalize(text); low=text.lower()
        has_wake=any(re.search(r"(?<!\w)"+w+r"(?!\w)", n) or w in low for w in WAKE)
        mention=any(normalize(m) in n or m in low for m in MENTION)
        vocative=any(normalize(v) in n.split() or v in low.split() for v in VOCATIVE)
        starts_wake=bool(n.split()) and n.split()[0] in WAKE
        addressed = has_wake and (starts_wake or vocative or not mention)
        if mention and not (starts_wake or vocative): addressed=False
        return {"normalized":n,"addressed":bool(addressed),"silent":not addressed,
                "wake":has_wake,"mention":mention}
    def stream_events(self, partials):
        locked=[]; events=[]
        for p in partials:
            words=p.split()
            while len(locked)<max(0,len(words)-1):
                locked.append(words[len(locked)]); events.append(("lock",locked[-1]))
            if self.hear(p)["addressed"]:
                events.append(("wake_early",p)); break
        return locked,events
    def transcribe(self, samples):
        return {"text":"","engine":None,"note":"ASR weights plug here; none bundled"}

def blood_route(frame):
    if not frame["addressed"]: return "stay_silent"
    return "weak_model_act"
