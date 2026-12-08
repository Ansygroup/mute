---
name: design-review
description: "Agent-style design review for static pages: hierarchy, typography scale, spacing grid, focus styles, image dimensions, inline styles. Idea adapted from google/elephant-goldfish-model (Apache-2.0, 24k+ stars); the checks are small dependency-free originals."
---
# design-review

Agent-style design review for static pages: hierarchy, typography scale, spacing grid, focus styles, image dimensions, inline styles. Idea adapted from google/elephant-goldfish-model (Apache-2.0, 24k+ stars); the checks are small dependency-free originals.

## Usage
- `node /opt/mute/scripts/design-review.mjs check --dir site/ [--json]` — list review findings in Arabic; exit 1 when something fails.
- Run after design-check (budgets/labels) and before the browser screenshot pass; fix findings, re-run.
