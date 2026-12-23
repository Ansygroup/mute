---
name: price-watch
description: 'Track product prices the user cares about: record each price check, see the trend and lowest seen, and get told when the target price is hit.'
---

# price-watch

Track product prices the user cares about: record each price check, see the trend and lowest seen, and get told when the target price is hit.

## Usage

- `node /opt/mute/scripts/price-watch.mjs add "product-name" --target 900 [--url URL]`
- `node /opt/mute/scripts/price-watch.mjs check "product-name" --price 850` — records a price point, reports trend and whether the target was hit.
- `node /opt/mute/scripts/price-watch.mjs list | history "name" | remove "name"`; `--json` on list.
- Fully offline; data lives in $MUTE_DATA_ROOT/price-watch.json (or `--file`).
- No scraping: the user (or an agent that checked a store) supplies the price at each check. Arabic output.
