# Zero tongue — first-sentence gate (Muse lane, original)

Why this slice: ear (ear-engine, dictation, turn-detector) and eye
(screen-diff) already have several batches; the tongue had voice/TTS
candidates but no measured decision for **when speaking may start**. This
gate is the contract-to-product wiring point between streaming generation
and Instinct's TTS product files: speak the first complete, safe sentence
immediately instead of waiting for the whole reply — without ever speaking
a secret, an unfinished number, a completion claim without evidence, or
the wrong language.

## Contract

Input: `buffer, is_final, expected_lang, expected_dialect, has_evidence,
stop, enabled` (language/dialect come from the ear).
Output: `decision, spoken_text, reasons, lang_detected, dialect_hint,
est_speak_ms`.
Decisions: `speak_now | hold_for_more | text_only | never_speak | stopped`.

Order of routes (Blood table in `tongue_gate.blood`, guard in
`tongue_guard.rs`, measured reference in `tongue_gate.py`):
stop → rollback flag → blank/noise controls → secrets (never spoken) →
code/paths (screen only) → completeness (terminator, dangling connector,
unclosed quote, number may continue) → language match (dialect soft, MSA
always allowed) → completion-claim honesty gate → URL stripped from
speech → length (safe early clause) → speak first sentence only.

## Guard / rollback / stop

- Stop/takeover/barge-in overrides every route, including mid-sentence;
  the Rust guard re-checks before audio starts.
- Rollback: `enabled=false` instantly restores wait-for-full-reply.
- `never_speak` always returns empty `spoken_text`; secrets stay masked
  on screen under the existing rules, never sent to TTS.
- No network, no cost, no external code/dependency, no model weights.

## Measured (local, this machine; see results.json)

- Held-out: 32/32 final (real-material style 23/23 Gulf/Egyptian/MSA/
  English, synthetic controls 9/9). Honest history: first held-out run
  was 31/32 twice; two general bug fixes followed (dot inside
  `build.py`/`3.5` is not a terminator; URLs exempt from path check),
  so this set is no longer pristine — next batch needs fresh held-out.
- Dev unit tests: 12/12 (`python3 -m unittest test_tongue_gate`).
- Latency: p50 0.0377 ms, p95 0.0457 ms per decision (1,920 evaluations,
  Python reference on this machine — not iPhone 11/Windows proof).
- Size: gate 8,698 B, Blood table 1,604 B, Rust guard 2,495 B.
- `est_speak_ms` is a speaking-rate estimate, not measured TTS audio.

## Limits (not proven)

No TTS engine wired, no real audio, no iPhone 11/Windows/battery/RAM
proof, Rust guard not compiled locally (no rustc here; CI/device by
Instinct), Blood table is a routing concept not an executed engine,
dialect detection is marker-based and soft by design, secret detection
is pattern-based (defence in depth, not a guarantee).
