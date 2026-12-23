---
name: daily-briefing
description: daily-briefing skill.
---

# Daily briefing

- Run `node /opt/mute/scripts/daily-briefing.mjs --city "Cairo"` for the current briefing; add `--tasks <file>` for open tasks and `--notes <file>` to include the 3 latest quick-note entries (use the quick-note file), `--json` for machine use.
- Weather comes from the free wttr.in service and needs no key; set MUTE_CITY for the default city.
- Answer in Arabic when the owner writes in Arabic.
- Offline check: tests/daily-briefing.test.sh uses a fixture response.
