#!/usr/bin/env python3
import json, statistics, time
from pathlib import Path
from senses_harness import (eye_look, eye_diff, ear_listen, context_pack,
                            blood_route, rust_guard, weak_model, SenseFrame, Memory)

HOME = Path.home()
manifest = json.loads((HOME/"workspace/mute-phone-all-images/manifest.json").read_text())
results = {}

# 1) Eye on 16 real screen files + weak model blind vs grounded
t0 = time.perf_counter(); eye_ms = []
blind_ok = grounded_ok = navy_found = 0
rows = []
for m in manifest:
    p = HOME / m["path"]
    s = time.perf_counter()
    eye = eye_look(p, m["label"])
    eye_ms.append((time.perf_counter()-s)*1000)
    ALIAS = {"Chat":"الشات","Menu":"القايمه","Ideas":"الافكار","Library":"المكتبه",
             "Files":"الملفات","Media":"الصور","Connectors":"الموصلات",
             "Activity":"النشاط","New":"مساحه","Settings":"الاعدادات",
             "Smoke":"الدخان","Mascot":"الماسكوت"}
    want_ar = ALIAS[m["label"].split()[0]]
    goal = f"ميوت افتح {want_ar}"
    blind = weak_model(goal, None)
    frame = SenseFrame(eye=eye, ear=ear_listen(goal, 0.8),
                       context={"aliases": ALIAS})
    grounded = weak_model(goal, frame)
    want = m["label"].split()[0]
    blind_ok += blind == want
    grounded_ok += grounded.split()[0] == want
    navy_found += eye["navy_ratio"] > 0.001
    rows.append({"label":m["label"],"navy":eye["navy_ratio"],
                 "dark":eye["dark_ratio"],"blind":blind,"grounded":grounded})
results["screens"] = {"n":len(manifest),"blind_ok":blind_ok,
                      "grounded_ok":grounded_ok,"navy_detected":navy_found,
                      "eye_ms_median":round(statistics.median(eye_ms),2),
                      "rows":rows}

# 2) Eye diff: same screen other platform vs different screen
by = {m["label"]: HOME/m["path"] for m in manifest}
results["diff"] = {
  "chat_ios_vs_android": eye_diff(by["Chat iOS approved"], by["Chat Android approved"]),
  "chat_vs_settings": eye_diff(by["Chat iOS approved"], by["Settings"]),
  "chat_vs_itself": eye_diff(by["Chat iOS approved"], by["Chat iOS approved"]),
}

# 3) Ear normalization on dialect phrases
phrases = ["ميوت ابغى افتح الاعدادات","عايز اشوف الصور دلوقتي","شو صار بالشغل",
           "ليه ما رديت كده","بدي ارفع الملفات هلا","ايش افضل شيء موجود",
           "mute open settings","كلام مع الناس بره"]
ears = [ear_listen(p, 0.8 if i<7 else 0.3) for i,p in enumerate(phrases)]
results["ear"] = {"n":len(phrases),
                  "wake_detected": sum(e["wake"] for e in ears),
                  "normalized": [e["normalized"] for e in ears],
                  "silent_when_not_addressed": ears[-1]["addressed_to_mute"] is False}

# 4) Context pack + memory
docs = ["تصميم الشات معتمد فقاعات مدورة","الدخان الخارجي اطار كحلي",
        "الماسكوت عيون ناعمة","الاعدادات خمسة صفوف","الصوت انجليزي ذكري"]
pack = context_pack("ايه تصميم الشات والدخان", docs, 60)
mem = Memory(); mem.remember("الشات معتمد","ansy"); mem.remember("سر مؤقت","x")
forgot = mem.forget("سر")
results["context"] = {"kept":pack["kept"],"chars":pack["chars"],
                      "memory_recall":len(mem.recall("الشات")),"forgot":forgot}

# 5) Blood route + Rust guard cases
cases = [
  (SenseFrame(eye={"elements":[{"confidence":0.9}]}), "افتح الاعدادات"),
  (SenseFrame(eye={"elements":[{"confidence":0.3}]}), "اضغط الزر"),
  (SenseFrame(ear={"addressed_to_mute":False}), "كلام عادي"),
  (SenseFrame(), "احذف الملف وانشر"),
]
results["blood"] = [blood_route(f,g)["route"] for f,g in cases]
results["guard"] = [rust_guard(a,["mute"])["allow"] for a in
                    [{"kind":"tap","app":"mute"},{"kind":"pay","app":"mute"},
                     {"kind":"tap","app":"bank"}]]
results["total_ms"] = round((time.perf_counter()-t0)*1000,1)
Path(__file__).with_name("results.json").write_text(
    json.dumps(results, ensure_ascii=False, indent=1))
print(json.dumps({k:v for k,v in results.items() if k!="screens"},
                 ensure_ascii=False, indent=1))
print("screens:", {k:v for k,v in results["screens"].items() if k!="rows"})
