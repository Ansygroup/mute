---
name: remind
description: remind skill.
---

# Remind

- A reminder is scheduled work: call `mute schedule_create` with the reminder text as the final prompt and the time the owner gave (a one-off `runAt` with offset, or a five-field cron for a repeat). `schedule_list` finds one that already exists, `schedule_update` moves it, and `schedule_pause` stops it.
- Do not keep a reminder in a local file. A reminder that only fires when something reads the file is not a reminder, so there is no script for this and nothing to check later.
- Answer in the owner's language.
