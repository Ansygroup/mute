import json, statistics, time
from projects_merged import Ear, Eye, Tongue, Context, Memory, blood_route

checks = {}
ear = Ear()
checks["vad_silence_no_asr"] = ear.feed("x", speech=False) is None
ear.feed("افتح"); ear.feed("الإعدادات")
o = ear.finish()
checks["ear_second_pass"] = o.text == "افتح الإعدادات" and o.confidence > 0.9
ear.feed("كلام للناس")
checks["ear_undirected_silence"] = \
    blood_route(ear.finish(directed=False)) == "silence"

eye = Eye()
tree = [{"label": "Settings"}, {"label": "pw", "secret": True}]
o = eye.see(tree)
checks["eye_tree_masked"] = "1 masked" in o.text and o.source == "tree"
checks["eye_blank_escalates"] = Eye().see([]).escalation == "blank-or-noise"
checks["eye_ocr_fallback"] = Eye().see([], "نص").source == "ocr-fallback"

t = Tongue(installed=False)
checks["tongue_pack_optional"] = t.say(["مرحبا"]).escalation != ""
t = Tongue(installed=True)
checks["tongue_first_sentence"] = t.say(["أولا", "ثانيا"]).text == "أولا"
checks["tongue_interrupt"] = t.interrupt() is True

c = Context(budget=10)
c.add("a", "12345"); c.add("b", "123456", deps=("a",)); c.add("c", "12")
c.pack(["a", "b", "c"])
checks["context_declared_drop"] = c.dropped == ["b"]
checks["context_invalidate_radius"] = c.invalidate("a") == ["b"]

m = Memory()
m.put("goal", "finish phone", "ansy")
m.put("draft", "maybe", "agent", branch="exp")
checks["memory_guarded_merge"] = m.merge_branch("exp") == "confirm"
checks["memory_merge_confirmed"] = \
    m.merge_branch("exp", confirmed=True) == "merged"
m.put("x", "y", "agent", branch="bad")
checks["memory_rollback"] = m.rollback("bad") == "rolled-back" \
    and "x" not in m.items
checks["memory_forget"] = m.forget("goal") and not m.sharing

checks["route_danger_confirm"] = blood_route(o, "pay now") == "confirm"
checks["route_out_of_scope_deny"] = \
    blood_route(o, "open", in_scope=False) == "deny"

times = []
for _ in range(200):
    s = time.perf_counter(); Eye().see(tree); times.append(
        (time.perf_counter() - s) * 1000)
res = {"checks": checks, "passed": sum(checks.values()),
       "total": len(checks), "eye_p50_ms": round(statistics.median(times), 4),
       "limits": "contracts only; no ASR/TTS/OCR weights installed or copied; "
                 "not iPhone 11/Windows/battery proof"}
print(json.dumps(res, ensure_ascii=False, indent=1))
open("results.json", "w").write(json.dumps(res, ensure_ascii=False, indent=1))
assert res["passed"] == res["total"]
