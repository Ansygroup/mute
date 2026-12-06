---
name: remind
description: remind skill.
---
# Remind
- `node scripts/remind.mjs add "text" --in 30m` or `--at 18:00`; `list` shows due and next-24h reminders, `--all` for everything, `--json` for machine use.
- Stored in ~/.nod-reminders.json (offline). Reminders fire only when checked — mention the list when the owner asks or when a reminder is due in a briefing.
- Answer in the owner's language.
