---
name: cron-explain
description: Explain a cron expression in Arabic and compute upcoming run times, offline. Use when the owner asks what a schedule means or when it will next run.
---

# Cron explain

Run `node /opt/mute/scripts/cron-explain.mjs "MIN HOUR DOM MON DOW" [--next N] [--json]`. It explains the schedule in Arabic (minutes, hours, days, months, weekdays) and can list the next N run times. No API key needed. Idea adapted from kelektiv/node-cron (MIT).
