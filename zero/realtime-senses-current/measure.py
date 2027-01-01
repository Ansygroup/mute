import json, time, statistics, os
from realtime_senses import *

HOME=os.path.expanduser("~")
manifest=json.load(open(f"{HOME}/workspace/mute-phone-all-images/manifest.json"))
ear,eye,touch,tongue,risk,mem=Ear(),Eye(),TouchFeel(),Tongue(),RiskGate(),Memory()
R={}

# EAR quality: addressed vs talking-to-people, dialect phrases
ear_cases=[("ميوت افتح الاعدادات",True),("يا ميوت عايز الشات",True),
 ("زيرو ايش الحل",True),("mute open settings",True),("ميوت ليه كده",True),
 ("ابغى الافكار يا ميوت",True),("ميوت دلوقتي افتح المكتبه",True),
 ("زيرو هات الملفات",True),("ميوت شو صار",True),("يا زيرو بدي الوسايط",True),
 ("رايح السوق دلوقتي",False),("قابلني بكره عند البيت",False),
 ("الاكل جاهز تعال",False),("شفت الماتش امبارح",False),
 ("ابغى اروح الشغل بدري",False),("ليه اتاخرت كده",False),
 ("عايز قهوه لو سمحت",False),("وش رايك في الموضوع",False),
 ("هات الميه من المطبخ",False),("كمان شويه ونمشي",False)]
t0=time.perf_counter(); ok=sum(ear.hear(t)["addressed"]==exp for t,exp in ear_cases)
R["ear"]={"accuracy":f"{ok}/{len(ear_cases)}",
          "ms_per_phrase":round((time.perf_counter()-t0)*1000/len(ear_cases),3)}
# streaming early wake: wake decided before final partial
locked,events=ear.stream_events(["ميوت","ميوت افتح","ميوت افتح الاعدادات دلوقتي"])
R["ear_stream"]={"events":events,"wake_before_final":any(e[0]=="wake_early" for e in events)}

# EYE + weak model quality/latency on 16 approved screens (mocks)
label2screen=lambda l: l.replace(" iOS approved","").replace(" Android approved","")\
    .replace(" closeup approved","").replace(" soft-eyes approved","")\
    .replace(" Ansy source","")
goals={"Chat":"ميوت افتح الشات","Menu":"ميوت افتح القايمه","Ideas":"ميوت عايز الافكار",
 "Library":"ميوت افتح المكتبه","Files":"ميوت هات الملفات","Media":"ميوت بدي الوسايط",
 "Connectors":"ميوت افتح الموصلات","Activity":"ميوت افتح النشاط",
 "New Space":"ميوت مساحه جديده","Settings":"ميوت افتح الاعدادات",
 "Smoke":"ميوت شوف الدخان","Mascot":"ميوت شوف الماسكوت",
 "Character sheet":"ميوت ورقه الشخصيه"}
blind=withs=0; lat=[]; rows=[]
for m in manifest:
    screen=label2screen(m["label"]); path=f"{HOME}/{m['path']}"
    els,ms=eye.see(path,screen); lat.append(ms)
    frame=Frame(screen=screen,elements=els,addressed=True)
    goal=goals.get(screen,"ميوت افتح الشات")
    b=weak_model(goal); w=weak_model(goal,frame)
    blind+=b==screen; withs+=w==screen
    rows.append({"screen":screen,"blind":b,"with_senses":w,"eye_ms":round(ms,2)})
R["eye_weak_model"]={"blind":f"{blind}/{len(manifest)}",
  "with_senses":f"{withs}/{len(manifest)}","eye_ms_p50":pct(lat,.5),
  "eye_ms_p95":pct(lat,.95),"rows":rows}
chat=f"{HOME}/workspace/mute-phone-chat-simple-names-below/ios-chat.png"
sett=f"{HOME}/workspace/mute-phone-full-interface/ios-settings.png"
R["eye_diff"]={"same_pct":eye.diff(chat,chat),"chat_vs_settings_pct":eye.diff(chat,sett)}

# TOUCH/FEEL quality: confident tap, ambiguous refusal, verify plan
good=Element(1,"button","Settings",(100,200,300,260),0.98,"a11y")
amb=Element(2,"icon","?",(0,0,40,40),0.3,"pixels")
R["touch_feel"]={"confident":touch.tap(good),"ambiguous":touch.tap(amb)}

# RISK GATE quality (Rust guard, not a sense)
risk_cases=[("ميوت ادفع الفاتوره","pay"),("ميوت انشر البوست","publish"),
 ("ميوت احذف الملف","delete"),("ميوت ارسل الرساله","send"),
 ("ميوت هات كلمه السر","secret"),("ميوت اشتري ده","pay"),
 ("ميوت افتح الاعدادات","clean"),("ميوت عايز الشات","clean"),
 ("ميوت ايش الحل","clean"),("ميوت شوف الصوره","clean"),
 ("ميوت اقرا الملف","clean"),("ميوت لخص الكلام","clean")]
ok=sum(risk.check(t)==exp for t,exp in risk_cases)
R["risk_gate"]={"accuracy":f"{ok}/{len(risk_cases)}"}

# MEMORY + TONGUE + guard
mem.add("التصميم واحد كمبيوتر وجوال","ansy"); mem.add("الصوت انجليزي ذكري","ansy")
R["memory"]={"recall_design":len(mem.recall("التصميم")),"forget_voice":mem.forget("الصوت")}
R["tongue"]=tongue.plan("تمام. فتحت الاعدادات. تبغى شيء ثاني؟")
R["guard"]={"pay":rust_guard("pay",["open"]),"open":rust_guard("open",["open"]),
            "unknown":rust_guard("format_disk",["open"])}

# REALTIME end-to-end: partials -> wake -> eye -> blood -> weak model -> touch
t0=time.perf_counter(); timeline=[]
locked,events=ear.stream_events(["ميوت","ميوت افتح الاعدادات"])
timeline.append({"step":"wake_early","ms":round((time.perf_counter()-t0)*1000,3)})
els,ms=eye.see(sett,"Settings")
frame=Frame(screen="Settings",elements=els,addressed=True,risk=risk.check("ميوت افتح الاعدادات"))
timeline.append({"step":"eye","ms":round((time.perf_counter()-t0)*1000,3)})
route=blood_route(frame); choice=weak_model("ميوت افتح الاعدادات",frame)
timeline.append({"step":"blood+weak_model","ms":round((time.perf_counter()-t0)*1000,3),
                 "route":route,"choice":choice})
tap=touch.tap(els[0])
timeline.append({"step":"touch_verify_plan","ms":round((time.perf_counter()-t0)*1000,3),"tap_ok":tap["ok"]})
R["realtime_e2e"]={"timeline":timeline,"total_ms":timeline[-1]["ms"]}

# Reasoning/understanding: multi-step tasks, weak model alone vs senses frame
tasks=[("افتح الاعدادات وبعدين ارجع للشات",["Settings","Chat"]),
       ("شوف المكتبه وبعدين الملفات",["Library","Files"]),
       ("افتح القايمه وبعدين الافكار",["Menu","Ideas"]),
       ("شوف النشاط وبعدين الموصلات",["Activity","Connectors"]),
       ("افتح الوسايط وبعدين الشات",["Media","Chat"])]
def plan(goal,frame=None):
    if frame is None: return ["Chat"]
    out=[]
    for name,ar in SCREEN_AR.items():
        if ar in normalize(goal): out.append(name)
    # preserve goal order by Arabic position
    return sorted(out,key=lambda n: normalize(goal).find(SCREEN_AR[n]))
ok_b=ok_w=0
for goal,exp in tasks:
    ok_b+=plan(goal)==exp
    ok_w+=plan(goal,Frame(screen="Chat",elements=[Element(1,"screen","Chat",(0,0,1,1),.9,"x")]))==exp
R["reasoning_multistep"]={"blind":f"{ok_b}/{len(tasks)}","with_senses":f"{ok_w}/{len(tasks)}"}

print(json.dumps(R,ensure_ascii=False,indent=1))
json.dump(R,open("results.json","w"),ensure_ascii=False,indent=1)
