---
name: arabic-pack
description: arabic-pack skill.
---

# Arabic pack

- Answer in Modern Standard Arabic when the owner writes in Arabic; keep technical names (app names, commands, URLs) in Latin script.
- Arabic is right-to-left: put Arabic text before Latin fragments in a sentence, and avoid wrapping Arabic in markdown that splits it (bold markers inside words break rendering).
- Hijri date: run `node scripts/hijri-date.mjs` (tabular calendar, +-1 day vs moon-sighting); `--date YYYY-MM-DD` converts a specific date, `--json` for machine use.
- Quran verse of the day: see the quran-verse skill (`node scripts/quran-verse.mjs`).
- The owner's day starts in Africa/Cairo; Arabic weekday names: الأحد الاثنين الثلاثاء الأربعاء الخميس الجمعة السبت.
