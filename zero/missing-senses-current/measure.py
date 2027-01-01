"""Measure the missing-senses contracts, including blank/noise controls."""
import json
import statistics
import time

from missing_senses import (BatteryGuard, ConnectedMemory, Element, EyeContract,
                            PersistentContext, SkillRegistry, TongueContract,
                            TouchContract, blood_route)

eye, tongue, touch = EyeContract(), TongueContract(), TouchContract()
tree = [Element("e1", "button", "Settings", (0, 0, 10, 10), 0.95, "accessibility"),
        Element("e2", "button", "Library", (0, 20, 10, 30), 0.9, "accessibility"),
        Element("e3", "button", "Settings", (0, 40, 10, 50), 0.4, "detector")]
obs = eye.observe(tree)
controls = [eye.observe([], blank=True), eye.observe([], noise=True),
            eye.observe([], ocr_text="")]
eye_ok = (obs.confidence >= 0.7 and eye.find(obs, "Library") is not None
          and eye.find(obs, "Settings") is not None
          and all(c.confidence == 0.0 and c.escalation for c in controls))

plan = tongue.plan("تمام. هفتح الإعدادات دلوقتي.", "ar", "egyptian")
tongue_ok = plan["first_chunk"] == "تمام" and plan["interruptible"]

press = touch.press(eye.find(obs, "Library"), 0.0, 0.21)
refuse = touch.press(None, 0.0, 0.0)
touch_ok = press["acted"] and press["verified"] and not refuse["acted"]

ctx = PersistentContext(budget_bytes=60)
ctx.put("goal", "finish mute phone design")
ctx.put("noise", "x" * 80)
packed = ctx.pack("mute phone")
ctx_ok = packed["kept"][0]["key"] == "goal" and packed["dropped"] == ["noise"]
ctx_ok = ctx_ok and ctx.invalidate("goal") and not ctx.pack("mute")["kept"]

mem = ConnectedMemory()
mem.remember("design", "navy smoke frame approved", "ansy-2026-12-30")
mem.remember("secret-topic", "private note", "ansy", share=False)
mem_ok = (len(mem.recall("smoke")) == 1 and mem.shareable() == []
          and mem.forget("secret-topic") == 1 and len(mem.items) == 1)

reg = SkillRegistry()
reg.register("media", {"metadata", "subtitles"})
skill_ok = reg.allowed("media", "metadata") and not reg.allowed("media", "network")

bat = BatteryGuard()
battery_ok = (bat.decide(0, True, 50) == "wake"
              and bat.decide(300, False, 50) == "sleep"
              and bat.decide(300, False, 10) == "sleep_deep"
              and bat.decide(5, False, 50) == "listen_light")

routes = [blood_route("open", "settings"), blood_route("pay", "settings"),
          blood_route("open", "bank"), blood_route("open", "settings", directed=False)]
route_ok = routes == ["execute", "confirm_ansy", "deny_out_of_scope", "silence"]

times = []
for _ in range(200):
    t0 = time.perf_counter()
    eye.observe(tree)
    blood_route("open", "settings")
    times.append((time.perf_counter() - t0) * 1000)
times.sort()

results = {
    "eye_contract": eye_ok, "controls_blank_noise_escalate": len(controls),
    "tongue_first_chunk_interruptible": tongue_ok,
    "touch_press_verify_refuse_ambiguous": touch_ok,
    "persistent_context_budget_declared_drop_invalidate": ctx_ok,
    "connected_memory_source_consent_forget": mem_ok,
    "skill_declared_permissions_no_network_default": skill_ok,
    "battery_sleep_wake_duty": battery_ok,
    "blood_routes": routes, "blood_route_ok": route_ok,
    "contract_latency_ms_p50": round(statistics.median(times), 4),
    "contract_latency_ms_p95": round(times[int(len(times) * 0.95)], 4),
    "limits": "contracts only; no ASR/TTS/OCR weights, no device or battery proof",
}
print(json.dumps(results, ensure_ascii=False, indent=2))
assert all([eye_ok, tongue_ok, touch_ok, ctx_ok, mem_ok, skill_ok, battery_ok, route_ok])
