#!/usr/bin/env python3
"""Original internal ECC-inspired loop gate, lesson memory, config checker.

Idea only from ECC (plan->test->implement->review->verify->remember->improve).
No ECC code, skills, or packages installed or copied. Stdlib only, zero cost.
Config checker inspects setting NAMES and boolean flags only; it never reads,
prints, or stores secret values.
"""
import hashlib, json, re, statistics, time
from datetime import date
from pathlib import Path

STAGES = {
 "plan": r"\b(plan|direction|next|priority)\b|خطة|التالي|أولوي",
 "test": r"\b(test|tests|held-out|measure|measured)\b|اختبار|قياس|مقاس",
 "implement": r"\b(implement|built|patch|slice|batch)\b|تنفيذ|دفعة",
 "review": r"\b(review|critique|audit|risk|blocked)\b|مراجعة|نقد|خطر",
 "verify": r"\b(verify|verified|evidence|result|passed|failed)\b|تحقق|دليل|نتيجة",
 "remember": r"\b(remember|memory|lesson|record|index)\b|ذاكرة|درس|فهرس|سجل",
 "improve": r"\b(improve|improvement|rollback|follow-up)\b|تحسين|رجوع|متابعة",
}

def loop_gate(text):
    present = [s for s, p in STAGES.items() if re.search(p, text, re.I)]
    return {"score": len(present), "present": present,
            "missing": [s for s in STAGES if s not in present],
            "complete": len(present) == len(STAGES)}

def lesson_entry(source_rel, text, lesson, supersedes=None):
    """Lesson memory row: source + fingerprint + verified date + chain."""
    return {"lesson": lesson, "source": source_rel,
            "sha256": hashlib.sha256(text.encode()).hexdigest(),
            "bytes": len(text.encode()), "verified": str(date.today()),
            "supersedes": supersedes}

RISKY_NAMES = re.compile(r"(token|secret|password|api[_-]?key|credential)", re.I)
def config_check(settings):
    """settings: dict name->bool/str-flag. Values of risky names are ignored
    except presence; findings name the setting, never its value."""
    findings = []
    for name, val in settings.items():
        low = name.lower()
        if RISKY_NAMES.search(name) and val not in (None, "", False):
            findings.append({"setting": name, "issue": "secret-like setting present; keep in vault, scoped, revocable"})
        if "approval" in low and val is False:
            findings.append({"setting": name, "issue": "approvals off"})
        if ("publish" in low or "deploy" in low or "merge" in low) and val is True:
            findings.append({"setting": name, "issue": "auto publish/deploy/merge on"})
        if ("telemetry" in low or "analytics" in low or "train_on" in low) and val is True:
            findings.append({"setting": name, "issue": "data sharing/training on; needs explicit consent"})
        if "unrestricted" in low and val is True:
            findings.append({"setting": name, "issue": "unrestricted mode on; money/privacy gates must stay"})
    return findings

REPORTS = [
 "zero-develop/ZERO-DEVELOP.md", "zero-real-test/ZERO-REAL-TEST.md",
 "zero-book-knowledge-ideas/BOOK-KNOWLEDGE-IDEAS.md",
 "zero-blood-all-projects/BLOOD-ALL-PROJECTS.md",
 "mute-phone-finish-app-now/FINISH-APP-NOW.md",
 "zero-hidden-teacher/HIDDEN-TEACHER.md",
 "zero-five-devices-train/FIVE-DEVICES-TRAIN.md",
 "zero-generation-ready/GENERATION-READY.md",
 "zero-ecc-idea/ECC-IDEA.md",
]
# Constructed config cases (no real secrets): expected finding counts.
CONFIG_CASES = [
 ({"approvals_required": True, "auto_merge": False, "analytics": False}, 0),
 ({"approval_gate": False, "auto_deploy": True}, 2),
 ({"api_key_present": True, "train_on_data": True, "unrestricted_mode": True}, 3),
 ({"theme": "dark", "language": "en"}, 0),
]

def main():
    root = Path.home() / "workspace"
    rows, lessons, times = [], [], []
    for rel in REPORTS:
        p = root / rel
        if not p.exists():
            continue
        text = p.read_text(errors="ignore")
        t0 = time.perf_counter()
        gate = loop_gate(text)
        times.append((time.perf_counter() - t0) * 1000)
        rows.append({"file": rel, **gate})
        if gate["missing"]:
            lessons.append(lesson_entry(rel, text,
                "missing loop stages: " + ",".join(gate["missing"])))
    cfg = []
    for settings, expected in CONFIG_CASES:
        got = config_check(settings)
        cfg.append({"settings": sorted(settings), "expected": expected,
                    "found": len(got), "pass": len(got) == expected})
    out = {
      "loop_gate": {"reports": len(rows),
        "complete": sum(r["complete"] for r in rows),
        "mean_score": round(statistics.mean(r["score"] for r in rows), 2),
        "median_ms": round(statistics.median(times), 3), "rows": rows},
      "lesson_memory": {"lessons": len(lessons), "entries": lessons},
      "config_checker": {"cases": len(cfg),
        "passed": sum(c["pass"] for c in cfg), "rows": cfg},
    }
    print(json.dumps(out, ensure_ascii=False, indent=2))

if __name__ == "__main__":
    main()
