# Plug Blood core lane into zero-pipeline — exact patch (patch-ready, not applied)

Status 2026-12-29 ~06:41 Cairo: `~/workspace/zero-pipeline/` was being
actively edited (zero_pipeline.py / test / bench modified minutes earlier,
Arabic-router wiring in flight, README stale vs code). Per instructions not
to edit active folders on conflict risk, this is a ready adapter + exact
patch instead of a forced edit. Apply when that work lands; adapter is
tested standalone (see README measurements).

## 1. Copy in (new files only, no edits to siblings)
- `../zero-blood-core/blood_adapter.py` stays in place; pipeline imports it
  like other siblings. Add `"zero-blood-core"` to the `_sibling` path tuple
  in `zero_pipeline.py` (near line 48).
- Ship `zero_blood_core` binary (287,920 B, Blood 0.0.25 pinned) beside it;
  never ship the 258 MB toolchain. Missing binary is safe: shell falls back.

## 2. Import fail-safe (mirrors Arabic router pattern)
```python
try:
    from blood_adapter import blood_hint
except Exception:
    blood_hint = None
```

## 3. Consult as additive hint before moe routing
In `ZeroPipeline.decide`, after existing keyword/graph evidence and before
`self.router.route(...)`:
```python
blood = blood_hint(text, device=self.device) if (blood_hint and text) else {"applied": False}
if blood.get("applied"):
    for name, score in blood["scores"].items():
        scores[name] = max(scores.get(name, 0.0), score)
trace["blood_core"] = {k: blood.get(k) for k in
    ("applied", "derivative", "intent", "danger", "privacy",
     "action", "confidence", "engine")}
```
Blood is global (all languages/scripts), so consult it for every text,
unlike the Arabic router which is Arabic/Arabizi-only. Moe router still
has the final say on specialists; Blood never loads anything.

## 4. Safety gate above Blood (hard rule)
```python
if blood.get("action") == "block":
    # secret-shaped request: no provider, no escalation, ask user to remove
    escalation_blocked = True
elif blood.get("action") == "ask_confirm":
    # danger >= 2: require Ansy/user confirmation before acting
    needs_confirmation = True
```
Blood can raise danger, never clear it; the shell already vetoes
secret/danger words even if Blood output is wrong.

## 5. Tests to add in test_zero_pipeline.py
- Blood hint applied for Spanish/Chinese/Russian text (global, not Arabic-only).
- Missing binary (`ZERO_BLOOD_BIN=/nonexistent`) → engine fallback, same trace shape.
- Password text → action block, no provider/escalation.
- Pay/delete text → ask_confirm.
- Blood scores never exceed 1.0 and never load >2 specialists (moe budget intact).

## Mute local endpoint wiring (note, not applied — active UI work)
In local Mute (`mute-local-complete`, active interface integration):
add `POST /api/skills/blood-route` in the Rust skills module that spawns
`zero_blood_core` with the v1 JSON contract, 2 s timeout, validates enums/
ranges, safety-vetoes secret/danger, falls back to existing Rust routing
on any failure. Register skill `blood-route` in the registry. Chat path
calls it for derivative/danger/privacy before generation; instant ack
stays first. Measure endpoint latency (spawn ~1.5 ms median locally)
before putting it in the hot path; long-lived sidecar if needed.
