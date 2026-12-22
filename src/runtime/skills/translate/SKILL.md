---
name: translate
description: translate skill.
---

# Translate

- Run `node scripts/translate.mjs "النص هنا"` (Arabic auto-translates to English, anything else to Arabic); `--to LANG` for other target languages, `--json` for machine use.
- Uses the free MyMemory API (no key, daily quota); mention it's machine translation for anything nuanced.
- Off by default: it sends text to MyMemory only when `MUTE_TRANSLATE_ONLINE=true` is set; otherwise it stops with a message and sends nothing.
- Offline check: tests/translate.test.sh uses a fixture response.
