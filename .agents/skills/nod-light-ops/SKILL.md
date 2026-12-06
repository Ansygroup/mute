---
name: nod-light-ops
description: Run and check Nod on a small machine (2 cores, 8GB). Use when starting Nod, checking it is up, saving RAM or running the repo scripts tests.
---
# Nod light ops
- Start: scripts/start-light.sh (Nod + idle stop of the nod-browser container).
- Check up: scripts/smoke.sh (waits for HTTP 200 on port 4310).
- Tests: scripts/test-parallel.sh runs tests/*.test.sh in parallel.
- Never print or share the Nod access link, API keys or tokens.
