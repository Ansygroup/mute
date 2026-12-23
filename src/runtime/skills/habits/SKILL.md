---
name: habits
description: habits skill.
---

# Habits

- `node /opt/mute/scripts/habits.mjs add "name"` creates a habit, `check "name"` marks today done, `list` shows checkboxes and streaks; `--json` for machine use.
- Data lives in ~/.nod-habits.json (or MUTE_HABITS_FILE), fully offline.
- Streaks count consecutive days ending today or yesterday (a streak is not broken until a full day is missed).
- Answer in the owner's language.
