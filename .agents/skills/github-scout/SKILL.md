---
name: github-scout
description: Scout free open-source GitHub projects worth merging into Mute. Use when asked to find tools, ideas or trending repos to adopt, or for a periodic open-source sweep.
---

# GitHub scout

- Run `node scripts/trending-scout.mjs --since daily` (or weekly) for the current trending list; `--json` for machine use.
- Filter for the owner's rule: only MIT/Apache or similarly free code may be merged; other licenses (GPL, AGPL, n8n's) are ideas only, never copied.
- Prefer projects that fill Mute's gaps (voice, memory, skills, agents). Report the top candidates with repo, stars gained and why they fit.
- Offline check of the parser: tests/trending-scout.test.sh uses a fixture page.
