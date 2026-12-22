---
name: next-prayer
description: Tell the user which prayer is next and how long until it, in Arabic with the English name.
---

# next-prayer

Tell the user which prayer is next and how long until it, in Arabic with the English name.

## Usage

- `node scripts/next-prayer.mjs` — next prayer + countdown for $MUTE_CITY/$MUTE_COUNTRY (default Cairo, Egypt).
- `--city NAME --country NAME --method N` to override; `--json` for machine-readable output.
- Method 5 (Egyptian General Authority of Survey) is the default.
- Free aladhan.com API, no key. Offline/test: `--fixture FILE --now HH:MM`.
- After Isha the next prayer is tomorrow's Fajr; output says "الفترة الحالية: قبل الفجر" when before Fajr.
