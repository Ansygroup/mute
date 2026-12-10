---
name: seo-check
description: "Check a page's SEO and social-preview tags: title, meta description, canonical, Open Graph and Twitter Card, and report in Arabic what is missing. Useful before publishing blog posts."
---

# seo-check

Check a page's SEO and social-preview tags: title, meta description, canonical, Open Graph and Twitter Card, and report in Arabic what is missing. Useful before publishing blog posts.

Idea adapted from the MIT-licensed metascraper project (https://github.com/microlinkhq/metascraper); the extraction here is a small dependency-free implementation, not copied code.

## Usage

- `node /opt/mute/scripts/seo-check.mjs https://example.com/post` — fetch and check live.
- `node /opt/mute/scripts/seo-check.mjs --fixture FILE [--json]` — offline/test against saved HTML.
