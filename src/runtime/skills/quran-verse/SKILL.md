---
name: quran-verse
description: quran-verse skill.
---

# Quran verse

- Run `node scripts/quran-verse.mjs` for today's verse (deterministic pick from all 6236 ayahs), `--ayah N` for a specific ayah number, `--lang <edition>` for another translation (default en.sahih), `--json` for machine use.
- Data comes from the free alquran.cloud API (no key). Arabic text is the Uthmani script edition.
- When the owner writes in Arabic, present the verse in Arabic first, then the translation.
- Offline check: tests/quran-verse.test.sh uses a fixture response (Al-Baqarah 2:255).
