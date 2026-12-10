---
name: json-fix
description: Repair malformed JSON from model output, offline. Use when a model or tool returns broken JSON (truncated, trailing commas, prose around it).
---

# JSON fix

Run `node /opt/mute/scripts/json-fix.mjs --file FILE` or pipe text via stdin. It extracts the JSON value from prose or code fences, closes truncated strings and brackets, and strips trailing commas, then prints valid JSON. No API key needed. Idea adapted from jsonrepair (ISC).
