#!/usr/bin/env python3
"""Original: senses + their skills + specialist agents around a weak model.

Architecture (Ansy 2027-01-01): senses are small specialist models/modules,
skills are how each sense is used, agents are specialists that run skills,
Blood routes between them, Rust-style guard denies by default, and the weak
model (later trained Zero, same contract) reasons only over SenseFrame.
No network, accounts, secrets, money, publishing. Local files only.
"""
from __future__ import annotations
import sys, time
from dataclasses import dataclass, field, asdict
from pathlib import Path
sys.path.insert(0, str(Path.home() / "workspace/zero-senses-harness"))
from senses_harness import (SenseFrame, eye_look, eye_diff, ear_listen,
                            tongue_plan, touch_plan, context_pack, Memory,
                            blood_route, rust_guard, weak_model)

# ---------- skills registry: sense -> skills (how the sense is used) ----------
SKILLS = {
    "ear":     ["wake-word", "dialect-normalize", "addressed-check", "silence-when-others"],
    "eye":     ["screen-read", "element-find", "diff-verify", "escalate-on-low-confidence"],
    "tongue":  ["speech-plan", "interrupt-on-speech", "first-sentence-first"],
    "touch":   ["tap-by-element-id", "type-plan", "verify-after-action", "refuse-ambiguous"],
    "context": ["budget-pack", "arabic-aliases", "drop-announced"],
    "memory":  ["recall-by-goal", "forget-by-topic", "source-every-item"],
}
# aliases in ear-folded form (ئ->ي, ة->ه) so they match normalized speech
ALIASES = {"Chat":"الشات","Menu":"القايمه","Ideas":"الافكار","Library":"المكتبه",
           "Files":"الملفات","Media":"الوسايط","Connectors":"الموصلات",
           "Activity":"النشاط","New Space":"مساحه","Settings":"الاعدادات",
           "Smoke":"الدخان","Mascot":"الماسكوت"}

@dataclass
class AgentResult:
    agent: str; skill: str; ok: bool; confidence: float
    evidence: dict = field(default_factory=dict); ms: float = 0.0

class SpecialistAgent:
    """One sense, its skills, one contract: run(task) -> AgentResult."""
    sense = "?"
    def run(self, task: dict) -> AgentResult: raise NotImplementedError
    def _timed(self, skill, fn):
        t0 = time.perf_counter(); ok, conf, ev = fn()
        return AgentResult(self.sense, skill, ok, conf, ev,
                           round((time.perf_counter()-t0)*1000, 3))

class EarAgent(SpecialistAgent):
    sense = "ear"
    def run(self, task):
        def go():
            f = ear_listen(task["transcript"], task.get("energy", 0.5))
            want = task.get("expect_addressed")
            ok = (f["addressed_to_mute"] == want) if want is not None else f["speech"]
            return ok, 0.9 if f["wake"] else 0.6, f
        return self._timed("wake-word+dialect-normalize+addressed-check", go)

class EyeAgent(SpecialistAgent):
    sense = "eye"
    def run(self, task):
        def go():
            f = eye_look(Path(task["image"]), task.get("label", ""))
            conf = max([e["confidence"] for e in f["elements"]] or [0])
            return bool(f["elements"]), conf, f
        return self._timed("screen-read+element-find", go)

class TongueAgent(SpecialistAgent):
    sense = "tongue"
    def run(self, task):
        def go():
            p = tongue_plan(task["text"], task.get("lang", "ar"))
            return bool(p["chunks"]) and p["interruptible"], 0.95, p
        return self._timed("speech-plan+interrupt-on-speech", go)

class TouchAgent(SpecialistAgent):
    sense = "touch"
    def run(self, task):
        def go():
            el = task["element"]
            if el["confidence"] < 0.5:   # refuse-ambiguous skill
                return False, el["confidence"], {"refused": "low-confidence"}
            plan = touch_plan(el)
            g = rust_guard({"app": task.get("app", "Mute"),
                            "kind": task.get("kind", "tap")}, ["Mute"])
            return g["allow"], el["confidence"], {"plan": plan, "guard": g}
        return self._timed("tap-by-element-id+verify-after-action", go)

class ContextAgent(SpecialistAgent):
    sense = "context"
    def run(self, task):
        def go():
            p = context_pack(task["goal"], task["docs"], task.get("budget", 1200))
            p["aliases"] = ALIASES
            return p["chars"] <= task.get("budget", 1200), 0.9, p
        return self._timed("budget-pack+arabic-aliases", go)

class MemoryAgent(SpecialistAgent):
    sense = "memory"
    def __init__(self): self.mem = Memory()
    def run(self, task):
        def go():
            if task.get("remember"):
                self.mem.remember(task["remember"], task.get("source", "ansy"))
            if task.get("forget"):
                n = self.mem.forget(task["forget"])
                return n > 0, 0.95, {"forgotten": n}
            hits = self.mem.recall(task.get("goal", ""))
            return bool(hits), 0.9, {"hits": hits}
        return self._timed("recall-by-goal+forget-by-topic", go)

AGENTS = {a.sense: a for a in
          [EarAgent(), EyeAgent(), TongueAgent(), TouchAgent(),
           ContextAgent(), MemoryAgent()]}

# ---------- supervisor: Blood routes, guard checks, weak model decides ----------
def supervise(goal_ar: str, image: Path, label: str, docs: list) -> dict:
    """Full loop: ear -> eye -> context -> Blood route -> guard -> weak model."""
    ear = AGENTS["ear"].run({"transcript": goal_ar, "energy": 0.8,
                             "expect_addressed": True})
    eye = AGENTS["eye"].run({"image": str(image), "label": label})
    ctx = AGENTS["context"].run({"goal": goal_ar, "docs": docs})
    frame = SenseFrame(ear=ear.evidence, eye=eye.evidence,
                       context=ctx.evidence)
    route = blood_route(frame, goal_ar)
    choice = weak_model(goal_ar, frame) if route["route"] == "weak_model_act" else None
    return {"route": route, "choice": choice,
            "agents": [asdict(ear), asdict(eye), asdict(ctx)],
            "frame_chars": frame.pack()[1]}
