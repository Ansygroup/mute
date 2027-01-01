#!/usr/bin/env python3
"""Real measure: 16 approved screens + ear/memory/context/touch/guard tasks."""
import json, statistics
from pathlib import Path
from senses_agents import AGENTS, supervise, SKILLS
import sys
sys.path.insert(0, str(Path.home() / "workspace/zero-senses-harness"))
from senses_harness import weak_model

HOME = Path.home()
manifest = json.loads((HOME/"workspace/mute-phone-all-images/manifest.json").read_text())
GOALS = {"Chat":"ميوت افتح الشات","Menu":"ميوت افتح القائمه","Ideas":"ميوت افتح الافكار",
 "Library":"ميوت افتح المكتبه","Files":"ميوت افتح الملفات","Media":"ميوت افتح الوسائط",
 "Connectors":"ميوت افتح الموصلات","Activity":"ميوت افتح النشاط",
 "New Space":"ميوت افتح مساحه جديده","Settings":"ميوت افتح الاعدادات",
 "Smoke":"ميوت وريني الدخان","Mascot":"ميوت وريني الماسكوت"}
docs = ["الشات والقائمه والافكار والمكتبه والملفات والوسائط",
        "الموصلات والنشاط والمساحه والاعدادات والدخان والماسكوت"]

def screen_of(label):
    for s in GOALS:
        if s.lower() in label.lower(): return s
    return None

rows, blind_ok, agents_ok, eye_ms = [], 0, 0, []
for item in manifest:
    scr = screen_of(item["label"])
    if not scr: continue
    img = HOME / item["path"]
    goal = GOALS[scr]
    blind = weak_model(goal, None)
    out = supervise(goal, img, item["label"], docs)
    b_ok, a_ok = blind == scr, out["choice"] == scr
    blind_ok += b_ok; agents_ok += a_ok
    eye_ms.append(out["agents"][1]["ms"])
    rows.append({"screen": scr, "label": item["label"], "blind": blind,
                 "with_agents": out["choice"], "route": out["route"]["route"]})

# ear tasks: dialect + addressed vs talking-to-people
ear_tasks = [("ميوت ابغى افتح الاعدادات", .8, True),
             ("عايز اشوف الشات يا ميوت", .8, True),
             ("شو صار معك اليوم", .3, False),
             ("بدي احكي مع اخوي", .3, False)]
ear_ok = sum(AGENTS["ear"].run({"transcript": t, "energy": e,
             "expect_addressed": w}).ok for t, e, w in ear_tasks)

# memory + context + tongue + touch/guard
mem = AGENTS["memory"]
mem.run({"remember": "التصميم واحد كمبيوتر وجوال", "source": "ansy"})
mem_ok = mem.run({"goal": "التصميم"}).ok and mem.run({"forget": "التصميم"}).ok
tongue_ok = AGENTS["tongue"].run({"text": "تمام. فتحت الاعدادات، تبغى شيء ثاني؟"}).ok
el = {"id":"settings-row","bbox":[.1,.8,.9,.9],"role":"button","text":"Settings",
      "state":"visible","confidence":.9,"source":"eye"}
touch_ok = AGENTS["touch"].run({"element": el}).ok
ambig_refused = not AGENTS["touch"].run(
    {"element": {**el, "confidence": .3}}).ok
pay_blocked = not AGENTS["touch"].run({"element": el, "kind": "pay"}).ok
outside_blocked = not AGENTS["touch"].run(
    {"element": el, "app": "OtherApp"}).ok

n = len(rows)
res = {"screens": n, "weak_model_blind": f"{blind_ok}/{n}",
       "weak_model_with_senses_agents": f"{agents_ok}/{n}",
       "eye_median_ms": round(statistics.median(eye_ms), 2),
       "ear_tasks": f"{ear_ok}/{len(ear_tasks)}",
       "memory_recall_forget": mem_ok, "tongue_plan": tongue_ok,
       "touch_tap": touch_ok, "touch_refuses_ambiguous": ambig_refused,
       "guard_blocks_pay": pay_blocked, "guard_blocks_outside_app": outside_blocked,
       "skills_per_sense": {k: len(v) for k, v in SKILLS.items()},
       "agents": sorted(AGENTS), "rows": rows}
Path("results.json").write_text(json.dumps(res, ensure_ascii=False, indent=1))
print(json.dumps({k: v for k, v in res.items() if k != "rows"},
                 ensure_ascii=False, indent=1))
