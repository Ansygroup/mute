#!/usr/bin/env python3
"""Original local prototype: strong senses harness around a weak model.

Senses turn raw reality into small structured frames; the weak model only
reasons over the frame. Blood routes, Rust-style guard checks policy.
No network, no accounts, no secrets. Eye reads real image files on disk.
"""
from __future__ import annotations
import hashlib, json, re, time
from dataclasses import dataclass, field, asdict
from pathlib import Path
from PIL import Image

HOME = Path.home()

# ---------- shared frame ----------
@dataclass
class Element:
    id: str; bbox: list; role: str; text: str; state: str
    confidence: float; source: str

@dataclass
class SenseFrame:
    ear: dict = field(default_factory=dict)
    eye: dict = field(default_factory=dict)
    touch: dict = field(default_factory=dict)
    context: dict = field(default_factory=dict)
    memory: list = field(default_factory=list)
    def pack(self, budget=1200):
        s = json.dumps(asdict(self), ensure_ascii=False)
        return s[:budget], len(s)

# ---------- EYE: pixels -> structured elements ----------
def _is_navy(px):  r,g,b = px[:3]; return b > 90 and b > r+30 and r < 90
def _is_dark(px):  r,g,b = px[:3]; return r < 40 and g < 45 and b < 70
def _is_bright(px): r,g,b = px[:3]; return r > 200 and g > 200 and b > 200

def eye_look(path: Path, label: str = "") -> dict:
    """Segment a real screen image into candidate elements by colour regions.
    Label stands in for the accessibility-tree name a real platform would give."""
    im = Image.open(path).convert("RGB")
    w, h = im.size
    small = im.resize((90, max(1, int(90*h/w))))
    px = small.load(); sw, sh = small.size
    counts = {"navy":0, "dark":0, "bright":0}
    navy_pts, bright_pts = [], []
    for y in range(sh):
        for x in range(sw):
            p = px[x,y]
            if _is_navy(p): counts["navy"] += 1; navy_pts.append((x,y))
            elif _is_dark(p): counts["dark"] += 1
            elif _is_bright(p): counts["bright"] += 1; bright_pts.append((x,y))
    total = sw*sh
    def bbox_of(pts):
        if not pts: return None
        xs=[p[0] for p in pts]; ys=[p[1] for p in pts]
        return [round(min(xs)/sw,3), round(min(ys)/sh,3),
                round(max(xs)/sw,3), round(max(ys)/sh,3)]
    elements = []
    if navy_pts:
        elements.append(Element("navy-region", bbox_of(navy_pts), "accent/bubble",
                                label, "visible", 0.8, "eye-segment"))
    if bright_pts:
        elements.append(Element("bright-region", bbox_of(bright_pts), "text/surface",
                                "", "visible", 0.6, "eye-segment"))
    return {
        "screen": label, "size": [w,h],
        "navy_ratio": round(counts["navy"]/total,4),
        "dark_ratio": round(counts["dark"]/total,4),
        "bright_ratio": round(counts["bright"]/total,4),
        "elements": [asdict(e) for e in elements],
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest()[:16],
    }

def eye_diff(a: Path, b: Path) -> dict:
    """Changed-region detection between two real frames."""
    ia = Image.open(a).convert("L").resize((90,160))
    ib = Image.open(b).convert("L").resize((90,160))
    pa, pb = ia.load(), ib.load()
    changed = [(x,y) for y in range(160) for x in range(90)
               if abs(pa[x,y]-pb[x,y]) > 40]
    if not changed:
        return {"changed_ratio":0.0, "region":None}
    xs=[c[0] for c in changed]; ys=[c[1] for c in changed]
    return {"changed_ratio": round(len(changed)/(90*160),4),
            "region":[round(min(xs)/90,3),round(min(ys)/160,3),
                      round(max(xs)/90,3),round(max(ys)/160,3)]}

# ---------- EAR: transcript -> intent frame (ASR itself is a plug-in) ----------
FOLD = str.maketrans("إأآةىؤئ", "اااهيوي")
DIALECT = {"ابغى":"اريد","عايز":"اريد","بدي":"اريد","شو":"ماذا","ايش":"ماذا",
           "ليه":"لماذا","كده":"هكذا","دلوقتي":"الان","هلا":"الان"}
def ear_listen(transcript: str, energy: float = 0.5) -> dict:
    t = transcript.translate(FOLD)
    words = [DIALECT.get(w,w) for w in re.findall(r"[\w\u0600-\u06FF]+", t)]
    wake = any(w in ("ميوت","mute") for w in words)
    return {"raw": transcript, "normalized": " ".join(words), "wake": wake,
            "speech": energy > 0.15,
            "addressed_to_mute": wake or energy > 0.6}

# ---------- TONGUE: reply -> speech plan (TTS itself is a plug-in) ----------
def tongue_plan(text: str, lang: str = "ar") -> dict:
    chunks = [c.strip() for c in re.split(r"[.،!؟\n]", text) if c.strip()]
    return {"lang": lang, "chunks": chunks, "pause_ms": 180,
            "interruptible": True}

# ---------- TOUCH: element -> safe action + verify ----------
def touch_plan(element: dict) -> dict:
    bb = element["bbox"]
    return {"action":"tap",
            "point":[round((bb[0]+bb[2])/2,3), round((bb[1]+bb[3])/2,3)],
            "verify":"eye_diff_after"}

# ---------- CONTEXT + MEMORY ----------
def context_pack(goal: str, docs: list, budget_chars: int = 1200) -> dict:
    gw = set(re.findall(r"[\w\u0600-\u06FF]+", goal.lower()))
    scored = sorted(docs, key=lambda d: -len(gw & set(
        re.findall(r"[\w\u0600-\u06FF]+", d.lower()))))
    out, used = [], 0
    for d in scored:
        if used + len(d) > budget_chars: continue
        out.append(d); used += len(d)
    return {"kept": out, "chars": used, "dropped": len(docs)-len(out)}

class Memory:
    def __init__(self): self.items = []
    def remember(self, text, source):
        self.items.append({"text":text,"source":source,"ts":int(time.time())})
    def recall(self, goal):
        gw = set(goal.split())
        return [i for i in self.items if gw & set(i["text"].split())]
    def forget(self, topic):
        n = len(self.items)
        self.items = [i for i in self.items if topic not in i["text"]]
        return n - len(self.items)

# ---------- BLOOD router + RUST-style guard ----------
DANGER = ("احذف","انشر","ادفع","حوّل","حول","كلمة السر","delete","publish","pay")
def blood_route(frame: SenseFrame, goal: str) -> dict:
    if any(d in goal for d in DANGER):
        return {"route":"guard_confirm","reason":"danger-word"}
    conf = max([e["confidence"] for e in frame.eye.get("elements",[])] or [0])
    if frame.eye and conf < 0.5:
        return {"route":"escalate_eye","reason":"low-eye-confidence"}
    if frame.ear and not frame.ear.get("addressed_to_mute"):
        return {"route":"stay_silent","reason":"not-addressed"}
    return {"route":"weak_model_act","reason":"frame-ready"}

def rust_guard(action: dict, allowed_apps: list) -> dict:
    """Mirror of the Rust policy gate: deny by default outside scope."""
    if action.get("app") and action["app"] not in allowed_apps:
        return {"allow": False, "reason": "app-out-of-scope"}
    if action.get("kind") in ("pay","publish","delete","send"):
        return {"allow": False, "reason": "needs-ansy-confirm"}
    return {"allow": True, "reason": "in-scope"}

# ---------- WEAK MODEL: keyword scorer, no senses of its own ----------
def weak_model(goal: str, frame: SenseFrame | None) -> str:
    """Chooses a screen/action. Alone it only sees the goal words;
    with senses it sees structured elements and can ground the choice."""
    screens = ["Chat","Menu","Ideas","Library","Files","Media",
               "Connectors","Activity","New Space","Settings","Smoke","Mascot"]
    if frame is None or not frame.eye:
        # blind: guess first keyword hit in goal, else Chat
        for s in screens:
            if s.lower() in goal.lower(): return s
        return "Chat"
    # grounded: eye sees the screen, context supplies Arabic aliases,
    # ear normalized the goal -> weak model just matches structured fields
    seen = frame.eye.get("screen","")
    aliases = frame.context.get("aliases", {})
    goal_norm = frame.ear.get("normalized", goal)
    for s in screens:
        if s.lower() in seen.lower() and aliases.get(s,"") in goal_norm:
            return s
    return "Chat"
