# Missing senses, context, memory and skills — original contracts

Written from reading only, not run inside the repo; CI is the checker.
The contracts were measured locally before upload; see `results.json`.

## What was missing, and the contract for each

- **Eye (real):** accessibility tree first, OCR fallback, frame diff,
  numbered elements `id/role/text/bbox/confidence/source`, escalate on low
  confidence, blank/noise frames never produce a confident element.
- **Tongue (installed):** first sentence first, interruptible on user
  speech, one language/variety per request, mixed-language replies are
  chunked in the same voice.
- **Touch (device):** press by element id only, dwell + haptic plan,
  verify by frame change after acting, refuse ambiguous/low-confidence.
- **Persistent context:** budgeted pack, goal-ranked, dropped items are
  declared never silent, explicit invalidation by key.
- **Connected memory:** source on every item, sharing consent off by
  default, forget by topic, recall by goal.
- **Skills:** declared permissions per skill, no network unless declared.
- **Battery:** sleep when quiet, wake for tasks, deep sleep under 15%,
  light listening otherwise; idle cost is measured on device, not claimed.
- **Routing:** Blood decides execute / confirm / deny / silence in real
  time; Rust (`guard.rs`) owns scope, confirmation and stop. No nose.

## Honest limits

Contracts only. No ASR, TTS or OCR weights are included and no external
engine is renamed Zero. This is not iPhone 11, Windows or battery proof.
Next: install licensed engines behind these contracts and measure on real
screens, real speech and Ansy's devices before adoption.
