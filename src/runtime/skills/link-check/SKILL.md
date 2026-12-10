---
name: link-check
description: Extract links from markdown/HTML and report broken ones. Idea adapted from lychee (Apache-2.0, https://github.com/lycheeverse/lychee, 4k+ stars); the scanner is a small dependency-free implementation.
---

# link-check

Extract links from markdown/HTML and report broken ones. Idea adapted from lychee (Apache-2.0, https://github.com/lycheeverse/lychee, 4k+ stars); the scanner is a small dependency-free implementation.

## Usage

- `node /opt/mute/scripts/link-check.mjs scan --dir site/ [--json]` — list all links.
- `node /opt/mute/scripts/link-check.mjs check --dir site/ [--status-map FILE] [--json]` — HEAD-check each link (10s timeout), exit 1 on broken ones.
- Run before publishing blog posts or landing pages; broken links hurt SEO and trust.
