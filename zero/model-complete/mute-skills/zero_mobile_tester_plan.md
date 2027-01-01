# Wiring plan: Zero mobile persona-tester → Mute Phone CI

Status: plan only, written from reading. No Mute Phone code was run,
built, tested, or edited for this. First real proof stays GitHub CI
plus Ansy's iPhone 11. Free only; no model spend, no accounts, no
secrets in traces.

## What exists now
`zero_mobile_tester.py` (original; idea-only inspiration from
pierridotite/mobile-agent-testers, MIT — no code/text/personas copied):
6 original personas, 5 tasks each with denominators and stop rules,
trace analysis (missing label, tiny tap target, low contrast, dead
end, repeated screen), per-persona scoring, evidence-cited report.
Measured on synthetic traces only (`zero_mobile_tester_bench.json`).

## Trace contract CI must emit (per persona, per task)
One JSON file per run, steps in order:
```json
{"persona_id": "arabic-reader", "task_id": "first-success",
 "steps": [{"screen_id": "home", "screenshot": "shots/001.png",
            "action": "tap:start",
            "elements": [{"id": "start", "label": "Start",
                          "clickable": true, "w_dp": 64, "h_dp": 56,
                          "fg": "#1A1408", "bg": "#F5EDD8"}]}]}
```
Elements come from the accessibility tree (Android UI Automator /
iOS XCUITest element snapshot), never from pixels. Screenshot is a
file reference for human evidence; the analyser does not read it.

## Wiring steps (later, on Ansy's word, draft PR / «ارفعوا» rules apply)
1. Android emulator job: after the existing screenshot step, dump the
   accessibility tree per scripted action and write the trace JSON
   beside the screenshots as a CI artifact. Scripted actions follow
   each persona brief (font scale, dark mode, locale set on the
   emulator before launch).
2. iOS simulator job: same, from the XCUITest element tree; note
   iOS sizes are points, treated as dp equivalents and labelled so.
3. A free CI step (no model calls) runs
   `python3 zero_mobile_tester.py` analysis over the trace artifacts
   and uploads the Markdown report. Non-blocking at first: findings
   can be wrong (declared colours, tree gaps), so a human triages
   before any finding becomes a blocking test.
4. Confirmed findings become deterministic UI tests in Mute Phone's
   own suite; the persona run stays exploratory.
5. Denominators in every report: personas run / 6, tasks passed / 5
   per persona, issues by kind, blocking count. No percentage
   without its denominator.

## Safety rules carried into CI
- Stop rules from the briefs are hard stops in the driver: payment,
  password/token/recovery prompts, non-test sign-in, step budget,
  3× repeated screen, never delete/send/publish/share.
- Synthetic/test data only; no real accounts, keys, or user screens.
- Traces and screenshots stay in CI artifacts of Ansy's own repo;
  nothing uploaded to third-party testing services.

## Honest limits until then
Synthetic detection (140/140 planted, 0 clean false positives) proves
the detectors, not the app. Real value needs real traces: tree
completeness, declared-vs-rendered contrast, Arabic shaping/RTL
layout, large-text truncation, and timing are all unmeasured until
CI emits traces and Ansy's device confirms.
