---
name: mute-light-ops
description: Run and check Mute on a small machine (2 cores, 8GB). Use when starting Mute, checking it is up, saving RAM or running the repo scripts tests.
---

# Mute light ops

- Start: scripts/start-light.sh (Mute + idle stop of the mute-browser container).
- Check up: scripts/smoke.sh (waits for HTTP 200 on port 4310).
- Tests: scripts/test-parallel.sh runs tests/*.test.sh in parallel.
- Never print or share the Mute access link, API keys or tokens.
