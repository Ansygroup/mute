#!/usr/bin/env python3
"""Synthetic benchmark. Deterministic. Denominators always printed.
Measures decision logic on invented cases + local CPU time of this code.
Does NOT measure real VAD/STT/TTS, real voices, Arabic dialect, noise, echo."""
import json, random, statistics, time
from turn_detector import (Vad, Frame, end_of_turn_score, classify_overlap,
                           shape_response, TRANSITIONS, State, BUDGET_MS)

rng = random.Random(20261229)

# ---- Synthetic end-of-turn cases: (silence_ms, partial, pitch, expected) ----
FINISHED = ["what is the weather tomorrow?", "open the notes app.",
            "remind me at five.", "كم الساعة الآن؟", "send it to the team.",
            "play the last recording.", "هل انتهى التحميل؟"]
OPEN = ["I want to go and", "the file is in the", "because", "يعني",
        "um", "I was thinking but", "send it to", "أو"]
cases_eot = []
for i in range(210):  # finished + real silence -> end
    cases_eot.append((rng.randint(650, 1150), rng.choice(FINISHED),
                      rng.uniform(-0.9, -0.4), "end_of_turn"))
for i in range(210):  # open/filler ending, even long pause -> continue
    cases_eot.append((rng.randint(300, 1000), rng.choice(OPEN),
                      rng.uniform(-0.2, 0.8), "continue"))
for i in range(120):  # finished words but only a breath pause -> continue
    cases_eot.append((rng.randint(80, 260), rng.choice(FINISHED),
                      rng.uniform(-0.9, -0.4), "continue"))

# ---- Synthetic overlap cases while speaking ----
ACK = ["uh-huh", "mm-hm", "yeah", "okay", "تمام", "صح"]
CONTENT = ["wait stop that", "no change it to Friday", "اسمع وقف هنا",
           "actually make it bigger", "hold on one second please"]
cases_ov = []
for i in range(150):
    cases_ov.append((rng.randint(150, 440), rng.choice(ACK),
                     rng.uniform(0.2, 0.5), "backchannel"))
for i in range(200):
    cases_ov.append((rng.randint(300, 1400), rng.choice(CONTENT),
                     rng.uniform(0.35, 0.95), "barge_in"))
for i in range(100):  # blips
    cases_ov.append((rng.randint(40, 170), rng.choice(["", "uh", "mm"]),
                     rng.uniform(0.2, 0.9), "continue"))

def run(cases, fn):
    ok, lat, conf = 0, [], {}
    for *args, expected in cases:
        t0 = time.perf_counter(); d = fn(*args)
        lat.append((time.perf_counter() - t0) * 1000)
        ok += d.kind == expected
        conf[f"{expected}->{d.kind}"] = conf.get(f"{expected}->{d.kind}", 0) + 1
    lat.sort()
    return {"correct": ok, "denominator": len(cases),
            "accuracy": round(ok / len(cases), 4), "confusion": conf,
            "latency_ms": {"p50": round(statistics.median(lat), 4),
                           "p95": round(lat[int(0.95 * len(lat)) - 1], 4),
                           "max": round(lat[-1], 4)}}

# ---- VAD frame throughput / hangover on synthetic energy trace ----
vad, frames = Vad(), 0
t0 = time.perf_counter()
for t in range(0, 60000, 20):  # 60 s synthetic, 20 ms frames
    speaking = (t // 4000) % 2 == 0
    vad.feed(Frame(t, 0.6 if speaking else 0.03)); frames += 1
vad_ms = (time.perf_counter() - t0) * 1000

# ---- Response shaping: tree-only vs image-on-demand (synthetic sizes) ----
tree = {"role": "screen", "label": "Notes", "children": [
    {"role": "button", "label": "New note", "action": "tap:new"},
    {"role": "list", "label": "3 notes", "children": [
        {"role": "row", "label": "Shopping", "action": "open:1"}]}]}
fake_image_b64 = "A" * 180_000  # SYNTHETIC placeholder, not a real screenshot
tree_only = json.dumps(shape_response(tree, "img://synthetic/1", False)).encode()
with_ref = json.dumps(shape_response(tree, "img://synthetic/1", True)).encode()
with_inline = json.dumps({**shape_response(tree, None, False),
                          "image_b64": fake_image_b64}).encode()

# ---- Loop contract sanity ----
valid = [(State.SPEAKING, "barge_in"), (State.SPEAKING, "backchannel"),
         (State.INTERRUPTED, "tts_stopped"), (State.LISTENING, "end_of_turn")]
invalid = [(State.INTERRUPTED, "tts_done"), (State.IDLE, "barge_in"),
           (State.SPEAKING, "end_of_turn")]

# ---- Adversarial synthetic cases: designed to expose limits, not to pass ----
adv_eot, adv_ov = [], []
for i in range(40):  # complete, long silence, but NO punctuation from STT
    adv_eot.append((rng.randint(750, 1050), "open the notes app please",
                    rng.uniform(-0.2, 0.2), "end_of_turn"))
for i in range(30):  # rising question, no '?' in partial yet
    adv_eot.append((rng.randint(750, 1050), "are we leaving now",
                    rng.uniform(0.4, 0.9), "end_of_turn"))
for i in range(30):  # looks finished, user actually still thinking
    adv_eot.append((rng.randint(750, 1050), "send it to the team.",
                    rng.uniform(-0.9, -0.5), "continue"))
for i in range(30):  # loud, long backchannel
    adv_ov.append((rng.randint(550, 900), "yeah yeah yeah",
                   rng.uniform(0.6, 0.9), "backchannel"))
for i in range(30):  # single urgent word
    adv_ov.append((rng.randint(220, 420), rng.choice(["stop", "وقف"]),
                   rng.uniform(0.35, 0.5), "barge_in"))
for i in range(30):  # acknowledgement dialect not in our small lexicon
    adv_ov.append((rng.randint(200, 400), "ايوا",
                   rng.uniform(0.25, 0.45), "backchannel"))

results = {
  "synthetic": True, "seed": 20261229,
  "adversarial_end_of_turn": run(adv_eot, end_of_turn_score),
  "adversarial_overlap": run(adv_ov, classify_overlap),
  "end_of_turn": run(cases_eot, end_of_turn_score),
  "overlap_barge_vs_backchannel": run(cases_ov, classify_overlap),
  "vad": {"frames": frames, "frame_ms": 20, "total_ms_for_60s_audio": round(vad_ms, 3),
          "us_per_frame": round(vad_ms * 1000 / frames, 2)},
  "response_shaping_bytes": {"tree_only_default": len(tree_only),
    "tree_plus_image_ref_on_demand": len(with_ref),
    "tree_plus_inline_image_synthetic_placeholder": len(with_inline),
    "saving_vs_inline_pct": round(100 * (1 - len(tree_only) / len(with_inline)), 2)},
  "loop_contract": {"valid_accepted": sum(k in TRANSITIONS for k in valid),
                    "valid_denominator": len(valid),
                    "invalid_rejected": sum(k not in TRANSITIONS for k in invalid),
                    "invalid_denominator": len(invalid)},
  "budgets_ms_our_targets_not_vendor": BUDGET_MS,
}
print(json.dumps(results, ensure_ascii=False, indent=2))
open("results.json", "w", encoding="utf-8").write(
    json.dumps(results, ensure_ascii=False, indent=2) + "\n")
