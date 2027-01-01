# Projects merged into Zero's senses harness (ideas, original code)

Ansy, 2027-01-01: add them, upload them, merge them. This batch merges
six project *ideas* into one original contract set. No code was copied
or installed from any project; no external engine is named Zero.

| Idea from | Merged as | Engine status |
|---|---|---|
| TinyASR (Rust) | Ear: VAD gate, streaming partials, second pass, one language pack | candidate only; pin commit + LICENSE/NOTICE before use (old copies GPL) |
| EYRA (Rust) | Eye: accessibility tree first, numbered refs, diff, OCR fallback, secret masking, read-only | build original; Windows idea, phone needs device proof |
| Pokka (Rust) | Tongue: optional multilingual pack, one variety per request, first sentence, instant interrupt | optional pack (~162MB), not base download |
| bctx (Blood) | Context: budgeted slices, impact radius, explicit invalidation, declared drops | original contract |
| BloodDB (Blood) | Memory branches, snapshots, guarded merge, rollback | original contract |
| Cortex (Rust) | Readable local memory: source/confidence/privacy per item, forget by topic, sharing off | original contract |

Architecture: six sense agents with skills inside the harness, one
`Observation` contract (scope, privacy class, escalation reason),
Blood routes in realtime (execute/confirm/deny/silence/escalate),
Rust guard owns scope and confirmation. No nose.

Measured locally by `measure.py` (see `results.json`): all contract
checks pass, including VAD silence, undirected-speech silence, secret
masking, blank escalation, OCR fallback, tongue interrupt, declared
context drops, invalidation radius, guarded memory merge and rollback.

Honest limits: contracts only. No ASR/TTS/OCR weights are included,
installed, or copied. This is not proof on iPhone 11, Windows, or
battery. Next: pin licences, plug licensed engines behind the
contracts one at a time, measure on Ansy's speech, screens, devices.
