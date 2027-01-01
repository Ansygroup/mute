import json, statistics, pathlib
from senses import *
root = pathlib.Path.home()/"workspace"
manifest = json.loads((root/"mute-phone-all-images/manifest.json").read_text())
ear,eye,tongue,touch,ctx,mem = Ear(),Eye(),Tongue(),Touch(),Context(),Memory()
rows=[]; eye_ms=[]
for m in manifest:
    path = root.parent/m["path"] if m["path"].startswith("workspace/") else root/m["path"]
    label=m["label"]; screen=label.replace(" approved","").replace(" iOS","").replace(" Android","").replace(" closeup","").strip()
    if "smoke" in label.lower(): screen="Smoke"
    if "mascot" in label.lower() and "sheet" not in label.lower(): screen="Mascot"
    if "sheet" in label.lower(): screen="Character sheet"
    goal=f"ميوت افتح {SCREEN_AR.get(screen,screen)}"
    heard=ear.hear(goal)
    els,ms=eye.see(str(path),screen,a11y=[("button","Settings",(10,10,90,50))])
    eye_ms.append(ms)
    frame=SenseFrame(screen,els,heard["normalized"],heard["addressed"])
    rows.append({"label":label,"screen":screen,"blind":weak_model(goal),
      "with_senses":weak_model(goal,frame),"route":blood_route(frame,goal),
      "elements":len(els),"eye_ms":round(ms,2)})
blind=sum(r["blind"]==r["screen"] for r in rows)
withs=sum(r["with_senses"]==r["screen"] for r in rows)
paths=[str(root.parent/m["path"]) for m in manifest]
diff_same=eye.diff(paths[0],paths[0]); diff_chat_set=eye.diff(paths[0],paths[-1])
region=eye.capture_region(paths[0],(0,0,100,100))
ear_cases=[ear.hear(t) for t in ["ميوت ابغى الاعدادات","ميوت عايز الملفات دلوقتي",
 "ميوت بدي شو صار","هلا كيفك اليوم"]]
locked=ear.stream(["ميوت افتح","ميوت افتح الاعدادات","ميوت افتح الاعدادات دلوقتي"])
mem.add("تصميم الشات معتمد","ansy 2026-12-30"); mem.add("الدخان 1.0cm","ansy")
recall=len(mem.recall("الشات")); forgot=mem.forget("الدخان")
plan=tongue.plan("تمام. فتحت الإعدادات. تبغى شيء ثاني؟")
tap=touch.tap(Element(1,"button","Settings",(10,10,90,50),0.98,"accessibility"))
refuse=touch.tap(Element(2,"icon","?",(0,0,10,10),0.3,"pixels"))
packed=ctx.pack(["الشات معتمد","الدخان معتمد","x"*500],budget=100)
res={"screens":len(rows),"weak_blind":f"{blind}/{len(rows)}","weak_with_senses":f"{withs}/{len(rows)}",
 "eye_median_ms":round(statistics.median(eye_ms),2),"diff_same_pct":diff_same,
 "diff_chat_vs_last_pct":diff_chat_set,"region_capture_px":list(region.size),
 "ear_addressed":sum(c["addressed"] for c in ear_cases),"ear_silent_unaddressed":ear_cases[-1]["silent"],
 "ear_stream_locked":locked,"memory_recall":recall,"memory_forgot":forgot,
 "tongue_first":plan["first"],"tongue_interruptible":plan["interruptible"],
 "touch_tap":tap,"touch_refuses_ambiguous":not refuse["ok"],
 "context_dropped_declared":len(packed["dropped_declared"]),
 "guard_pay":rust_guard("pay",["tap"]),"guard_outside":rust_guard("open_bank",["tap"]),
 "guard_allow":rust_guard("tap",["tap"]),
 "skills":{n:len(c.skills) for n,c in [("ear",ear),("eye",eye),("tongue",tongue),
   ("touch",touch),("context",ctx),("memory",mem)]},"rows":rows}
pathlib.Path("results.json").write_text(json.dumps(res,ensure_ascii=False,indent=1))
print(json.dumps({k:v for k,v in res.items() if k!="rows"},ensure_ascii=False,indent=1))
