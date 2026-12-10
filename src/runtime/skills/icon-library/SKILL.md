---
name: icon-library
description: Fetch lucide icons as SVG files for landing pages and demos built to the design-standard skill. Lucide is ISC-licensed (https://github.com/lucide-icons/lucide, 26k+ stars); always credit it in LICENSES.md.
---

# icon-library

Fetch lucide icons as SVG files for landing pages and demos built to the design-standard skill. Lucide is ISC-licensed (https://github.com/lucide-icons/lucide, 26k+ stars); always credit it in LICENSES.md.

## Usage

- `node /opt/mute/scripts/icon-get.mjs get heart star check --dir assets/icons` — download SVGs from the lucide repo.
- `node /opt/mute/scripts/icon-get.mjs check --dir assets/icons [--json]` — list what is vendored.
- Icon names are lowercase-dash (as in lucide.dev). Inline the SVG in HTML for styling with currentColor; keep dimensions set per the design standard.
