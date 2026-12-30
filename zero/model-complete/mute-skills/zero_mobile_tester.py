#!/usr/bin/env python3
"""Zero mobile persona-tester harness (original, idea-only inspiration).

Inspired by the general idea of persona-driven mobile testing
(pierridotite/mobile-agent-testers, MIT) -- no code, text, or personas
copied; every persona, brief, rule, and detector here is original.

What it does, locally and free, standard library only, no network:
  * defines original tester personas (Arabic user, large text, dark
    fast tapper, first-time user, low vision, impatient user),
  * generates a test brief per persona: goals, tasks, stop rules,
    and an explicit success denominator,
  * ingests a screenshot/action trace (stand-in/synthetic data today;
    real emulator/simulator traces later, see the wiring plan),
  * detects simple, checkable issues: missing label, tiny tap
    target, low contrast, dead end, repeated screen / loop,
  * scores pass/fail per persona against the denominator,
  * emits a bug report where every finding cites its evidence
    (step index + screenshot reference from the trace).

Honest limits: this analyses traces; it does not drive a phone,
see pixels, or prove real-device behaviour. Synthetic traces prove
the detectors fire on planted defects and stay quiet on a clean
trace -- nothing more. Contrast uses the trace's declared colours,
not sampled pixels. Labels/targets come from the trace's element
list (accessibility-tree style), so an element missing from the
trace is invisible here.
"""
from __future__ import annotations

import argparse
import json
import time
from dataclasses import dataclass, field, asdict

# ---------------------------------------------------------------- personas

@dataclass(frozen=True)
class Persona:
    id: str
    name: str
    locale: str            # language the tester reads
    font_scale: float      # system font scale they use
    dark_mode: bool
    tap_speed: str         # "slow" | "normal" | "fast"
    patience_steps: int    # gives up after this many steps per task
    min_tap_dp: float      # smallest tap target they can hit reliably
    min_contrast: float    # WCAG contrast ratio they need
    needs_labels: bool     # relies on spoken/written labels

PERSONAS: tuple[Persona, ...] = (
    Persona("arabic-reader", "Arabic reader", "ar", 1.0, False,
            "normal", 14, 48.0, 4.5, True),
    Persona("large-text", "Large-text user", "en", 1.6, False,
            "slow", 16, 56.0, 4.5, True),
    Persona("dark-fast-tapper", "Dark-mode fast tapper", "en", 1.0, True,
            "fast", 10, 48.0, 4.5, False),
    Persona("first-time", "First-time user", "en", 1.0, False,
            "slow", 18, 48.0, 4.5, True),
    Persona("low-vision", "Low-vision user", "en", 1.3, False,
            "slow", 16, 56.0, 7.0, True),
    Persona("impatient", "Impatient user", "en", 1.0, False,
            "fast", 6, 48.0, 4.5, False),
)

# Original task set: goal, the screen that proves success, hard stops.
TASKS: tuple[dict, ...] = (
    {"id": "first-success", "goal": "Reach a first useful result from a cold start",
     "success_screen": "result", "max_steps": 12},
    {"id": "start-stop", "goal": "Start the assistant, then stop it cleanly",
     "success_screen": "home", "max_steps": 8},
    {"id": "find-settings", "goal": "Open settings and return without changing anything",
     "success_screen": "home", "max_steps": 10},
    {"id": "recover-error", "goal": "Recover from an error screen back to a usable state",
     "success_screen": "home", "max_steps": 10},
    {"id": "read-status", "goal": "Read the current status and say what the app is doing",
     "success_screen": "status", "max_steps": 8},
)

STOP_RULES: tuple[str, ...] = (
    "Stop immediately on any payment, purchase, or money screen.",
    "Stop immediately on any password, token, or recovery-word prompt.",
    "Stop if asked to sign in to an account that is not a test account.",
    "Stop after the task step budget; record where you got stuck.",
    "Stop if the same screen repeats 3 times with no progress.",
    "Never delete, send, publish, or share anything during a test.",
)

def make_brief(persona: Persona) -> dict:
    """One brief per persona, with an explicit denominator."""
    return {
        "persona": asdict(persona),
        "tasks": [dict(t, step_budget=min(t["max_steps"], persona.patience_steps))
                  for t in TASKS],
        "denominator": len(TASKS),
        "stop_rules": list(STOP_RULES),
        "evidence_rule": "One screenshot reference per action; every "
                         "finding cites step index + screenshot reference.",
        "pass_bar": "Task passes only if the success screen is reached "
                    "inside the step budget with no blocking issue.",
    }

def all_briefs() -> list[dict]:
    return [make_brief(p) for p in PERSONAS]

# ---------------------------------------------------------------- detectors

def _luminance(hex_colour: str) -> float:
    h = hex_colour.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    r, g, b = (int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    def lin(c: float) -> float:
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)

def contrast_ratio(fg: str, bg: str) -> float:
    l1, l2 = _luminance(fg), _luminance(bg)
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)

@dataclass
class Issue:
    kind: str          # missing_label|tiny_tap_target|low_contrast|dead_end|repeated_screen
    severity: str      # blocking|major|minor
    persona_id: str
    task_id: str
    step: int
    screen_id: str
    evidence: str      # screenshot reference from the trace
    detail: str

def analyse_trace(persona: Persona, task: dict, trace: list[dict]) -> dict:
    """Analyse one task trace for one persona.

    Trace step shape (stand-in today, accessibility-tree style):
      {"screen_id": str, "screenshot": str, "action": str,
       "elements": [{"id": str, "label": str|None, "clickable": bool,
                     "w_dp": float, "h_dp": float,
                     "fg": "#rrggbb", "bg": "#rrggbb"}]}
    """
    issues: list[Issue] = []
    budget = min(task["max_steps"], persona.patience_steps)
    seen_run = 0
    prev_screen = None
    reached = False

    for i, step in enumerate(trace):
        screen = step.get("screen_id", "?")
        shot = step.get("screenshot", f"step-{i}.png")
        elements = step.get("elements", [])
        # Success counts only as the final screen: passing through
        # "home" at the start is not finishing a return-home task.
        reached = (i == len(trace) - 1 and len(trace) > 1
                   and screen == task["success_screen"])

        # repeated screen: same screen 3+ steps in a row
        seen_run = seen_run + 1 if screen == prev_screen else 1
        prev_screen = screen
        if seen_run == 3:
            issues.append(Issue(
                "repeated_screen", "major", persona.id, task["id"], i,
                screen, shot,
                "Same screen 3 steps in a row with no progress."))

        clickable = [e for e in elements if e.get("clickable")]
        # dead end: nowhere to tap and not the success screen
        if not clickable and screen != task["success_screen"]:
            issues.append(Issue(
                "dead_end", "blocking", persona.id, task["id"], i,
                screen, shot,
                "No tappable element and not the success screen."))

        for e in elements:
            label = (e.get("label") or "").strip()
            if e.get("clickable") and not label and persona.needs_labels:
                issues.append(Issue(
                    "missing_label", "major", persona.id, task["id"], i,
                    screen, shot,
                    f"Tappable element '{e.get('id', '?')}' has no label."))
            if e.get("clickable"):
                w, h = float(e.get("w_dp", 0)), float(e.get("h_dp", 0))
                if min(w, h) < persona.min_tap_dp:
                    issues.append(Issue(
                        "tiny_tap_target", "major", persona.id, task["id"],
                        i, screen, shot,
                        f"Element '{e.get('id', '?')}' is {w:.0f}x{h:.0f}dp, "
                        f"below this persona's {persona.min_tap_dp:.0f}dp."))
            fg, bg = e.get("fg"), e.get("bg")
            if fg and bg and label:
                ratio = contrast_ratio(fg, bg)
                if ratio < persona.min_contrast:
                    issues.append(Issue(
                        "low_contrast", "major", persona.id, task["id"], i,
                        screen, shot,
                        f"Text '{label[:24]}' contrast {ratio:.2f}:1, "
                        f"below this persona's {persona.min_contrast:.1f}:1."))

    within = len(trace) <= budget
    blocking = [x for x in issues if x.severity == "blocking"]
    passed = reached and within and not blocking
    return {
        "persona_id": persona.id, "task_id": task["id"],
        "passed": passed, "reached_success": reached,
        "steps": len(trace), "step_budget": budget,
        "issues": [asdict(x) for x in issues],
    }

def score_persona(persona: Persona, results: list[dict]) -> dict:
    passed = sum(1 for r in results if r["passed"])
    return {
        "persona_id": persona.id,
        "passed": passed, "denominator": len(TASKS),
        "score": f"{passed}/{len(TASKS)}",
        "issue_count": sum(len(r["issues"]) for r in results),
        "blocking": sum(1 for r in results for i in r["issues"]
                        if i["severity"] == "blocking"),
    }

def bug_report(results_by_persona: dict[str, list[dict]]) -> str:
    lines = ["# Zero mobile persona-tester report",
             "",
             "Evidence rule: every finding cites step + screenshot "
             "reference from its trace. Synthetic traces are labelled "
             "synthetic; this is not real-device proof.",
             ""]
    for pid, results in results_by_persona.items():
        persona = next(p for p in PERSONAS if p.id == pid)
        s = score_persona(persona, results)
        lines.append(f"## {persona.name} ({pid}) — {s['score']} tasks passed, "
                     f"{s['issue_count']} issues, {s['blocking']} blocking")
        for r in results:
            state = "PASS" if r["passed"] else "FAIL"
            lines.append(f"- [{state}] {r['task_id']}: {r['steps']}/"
                         f"{r['step_budget']} steps, success screen "
                         f"{'reached' if r['reached_success'] else 'not reached'}")
            for i in r["issues"]:
                lines.append(f"  - {i['kind']} ({i['severity']}) step "
                             f"{i['step']} screen '{i['screen_id']}' "
                             f"evidence {i['evidence']}: {i['detail']}")
        lines.append("")
    return "\n".join(lines)

# ------------------------------------------------------- synthetic fixtures
# Stand-in traces only. Planted defects are counted by hand below so the
# bench can measure detection against a known denominator.

def _el(eid, label, w=64, h=56, fg="#1A1408", bg="#F5EDD8", clickable=True):
    return {"id": eid, "label": label, "clickable": clickable,
            "w_dp": w, "h_dp": h, "fg": fg, "bg": bg}

def _step(screen, elements, action="tap"):
    return {"screen_id": screen, "screenshot": f"synthetic/{screen}.png",
            "action": action, "elements": elements}

def clean_trace(task: dict) -> list[dict]:
    """A clean synthetic trace: labelled, big, high-contrast, reaches goal."""
    return [
        _step("start", [_el("start", "Start"), _el("settings", "Settings")]),
        _step("working", [_el("stop", "Stop")]),
        _step(task["success_screen"], [_el("done", "Done")]),
    ]

def planted_trace(task: dict) -> tuple[list[dict], dict]:
    """Synthetic trace with hand-counted planted defects.

    Planted (persona-independent kinds; severity/persona filters in
    the bench account for label/contrast thresholds):
      missing_label x1, tiny_tap_target x1, low_contrast x1,
      dead_end x1, repeated_screen x1. Success screen never reached.
    """
    trace = [
        _step("start", [_el("mystery", None),                 # missing label
                       _el("tiny", "Go", w=24, h=24),        # tiny target
                       _el("faint", "Hint", fg="#B8AE96", bg="#F5EDD8")]),
        _step("stuck", [_el("note", "Wait", clickable=False)]),  # dead end
        _step("loop", [_el("retry", "Retry")]),
        _step("loop", [_el("retry", "Retry")]),
        _step("loop", [_el("retry", "Retry")]),              # repeated x3
    ]
    planted = {"missing_label": 1, "tiny_tap_target": 1, "low_contrast": 1,
               "dead_end": 1, "repeated_screen": 1}
    return trace, planted

# ------------------------------------------------------------------- bench

def run_bench(repeats: int = 50) -> dict:
    """Measure on synthetic traces. Labelled synthetic throughout."""
    t0 = time.perf_counter()
    per_persona: dict[str, dict] = {}
    total_planted = total_detected = total_false = 0
    results_by_persona: dict[str, list[dict]] = {}

    for persona in PERSONAS:
        results = []
        planted_n = detected_n = false_n = 0
        for task in TASKS:
            trace, planted = planted_trace(task)
            r = analyse_trace(persona, task, trace)
            results.append(r)
            found: dict[str, int] = {}
            for i in r["issues"]:
                found[i["kind"]] = found.get(i["kind"], 0) + 1
            # Persona filters change what counts as planted for them:
            # label-blind personas are not owed a missing-label finding;
            # contrast threshold differs (planted ratio ~1.9 fails all).
            expect = dict(planted)
            if not persona.needs_labels:
                expect.pop("missing_label")
            for kind, n in expect.items():
                planted_n += n
                detected_n += min(found.get(kind, 0), n)
            clean = analyse_trace(persona, task, clean_trace(task))
            false_n += len(clean["issues"])
            if not clean["passed"]:
                false_n += 1  # clean trace must pass; count failure as FP
        results_by_persona[persona.id] = results
        per_persona[persona.id] = {
            "planted": planted_n, "detected": detected_n,
            "clean_false_positives": false_n,
            "score_on_planted": score_persona(persona, results)["score"],
        }
        total_planted += planted_n
        total_detected += detected_n
        total_false += false_n

    # Runtime: repeat the full synthetic suite, report per-suite time.
    t1 = time.perf_counter()
    for _ in range(repeats):
        for persona in PERSONAS:
            for task in TASKS:
                trace, _ = planted_trace(task)
                analyse_trace(persona, task, trace)
                analyse_trace(persona, task, clean_trace(task))
    elapsed = time.perf_counter() - t1
    suites = repeats  # one suite = all personas x tasks x (planted+clean)

    return {
        "kind": "synthetic-bench",
        "label": "SYNTHETIC stand-in traces; not real-device testing",
        "personas": len(PERSONAS),
        "tasks_per_persona": len(TASKS),
        "denominator_per_persona": len(TASKS),
        "planted_defects_total": total_planted,
        "detected_total": total_detected,
        "detection_rate": round(total_detected / total_planted, 4)
        if total_planted else None,
        "clean_false_positives_total": total_false,
        "per_persona": per_persona,
        "runtime_ms_per_suite": round(elapsed / suites * 1000, 3),
        "runtime_suites_measured": suites,
        "first_pass_wall_s": round(t1 - t0, 4),
        "report_sample": bug_report(
            {PERSONAS[0].id: results_by_persona[PERSONAS[0].id]}),
    }

def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("command", choices=["briefs", "bench", "report"])
    ap.add_argument("--out", help="write bench JSON here")
    args = ap.parse_args()
    if args.command == "briefs":
        print(json.dumps(all_briefs(), ensure_ascii=False, indent=2))
    elif args.command == "report":
        results = {}
        for persona in PERSONAS:
            results[persona.id] = [
                analyse_trace(persona, task, planted_trace(task)[0])
                for task in TASKS]
        print(bug_report(results))
    else:
        bench = run_bench()
        text = json.dumps(bench, ensure_ascii=False, indent=2)
        if args.out:
            with open(args.out, "w", encoding="utf-8") as f:
                f.write(text + "\n")
        print(text)

if __name__ == "__main__":
    main()
