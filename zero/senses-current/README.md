# Zero senses — current clean batch (2027-01-01 Cairo)

Ansy chose this senses direction: original light senses inspired by EYRA
(eye), BloodASR (ear) and redshot (safe region capture), built as one
architecture — six sense agents (ear, eye, tongue, touch, context, memory)
with skills, Blood routing, Rust guard. Ideas only; no external code copied,
installed or run.

Measured locally on 16 approved design screens (mocks, not a running app):
weak model 3/16 without senses, 16/16 with senses; eye median ~53ms.
Engines (real ASR/TTS/OCR/accessibility tree) still plug in and must be
measured on Ansy's Windows and iPhone 11 before any claim.

Old removed from this batch: Instinct's earlier 3-sense formulation
(TinyASR/waraqa/Piper as the design, Qwen brain not built), superseded
chat/smoke/mascot versions, pycache, binaries, ROOM/instruction files.
This batch is additions only under `zero/senses-current/`; it does not
delete anything on main. Removing old senses from main needs Ansy's word
per PR and a merge he approves.

Written from reading only for external projects; local original code was
run and measured. GitHub CI is the checker for this batch.
