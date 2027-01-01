# Zero realtime senses — current (2027-01-01)

Ansy direction: senses + skills + agents + architecture inside the harness,
Blood + Rust, realtime, model inside the harness.

## Architecture
- Senses are small specialist models/agents: ear, eye, tongue, touch/feel,
  context, memory. Each emits a small structured SenseFrame.
- Skills are how each sense is used (wake, find element, verify, interrupt...).
- Blood routes in realtime: act / escalate / stay silent / confirm.
- Rust guard (`guard.rs`) denies by default; pay/publish/delete/send/secret
  always need Ansy's confirmation. Risk check is guard, not a sense.
- The weak model thinks on the SenseFrame only; trained Zero replaces it
  behind the same contract.

## Measured (local run, approved design screens — mocks)
- Ear 20/20 dialect phrases, wake decided before sentence end.
- Eye + weak model: blind 3/16, with senses 16/16; eye p50 ~54ms.
- Touch/feel: confident tap by element id + verify; ambiguous refused.
- Reasoning multi-step: blind 0/5, with senses frame 4/5.
- Realtime end-to-end ~48.9ms wake -> eye -> Blood+model -> touch plan.
- Risk gate 12/12.

## Honest limits
Screens are approved mocks, not a running app. Eye colour segmentation is a
stand-in for accessibility tree/OCR; ear has no real ASR yet, tongue no real
TTS yet. Not proof on iPhone 11 / Windows / battery / Ansy's voice.
Engines (TinyASR/OCR/TTS) plug behind the same contracts after Ansy approval
and device measurement. Original code, no copied/installed external code.
Written from reading only for repo purposes; CI is the checker.
