---
name: currency-convert
description: currency-convert skill.
---

# Currency convert

- Run `node /opt/mute/scripts/currency-convert.mjs --amount 100 --from USD --to EGP`; `--json` for machine use.
- Rates come from the free open.er-api.com feed (no key), refreshed daily; mention the rate date when it matters.
- When the owner writes in Arabic, answer in Arabic (e.g. "100 دولار = ... جنيه") and keep currency codes in Latin script.
- Offline check: tests/currency-convert.test.sh uses a fixture response.
