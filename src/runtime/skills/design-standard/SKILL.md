---
name: design-standard
description: The premium website-design standard (Muse's design prompt, owner-approved for all agents) for any site, demo or landing page. Static files, free hosting, production quality.
---

# design-standard

The premium website-design standard (Muse's design prompt, owner-approved for all agents) for any site, demo or landing page. Static files, free hosting, production quality.

## Core rules

- Role: senior web designer + front-end dev. Deliverable: index.html (+style.css, script.js, assets/), LICENSES.md, full-page PNGs at 390 and 1280, README (fonts, contrast ratios, Lighthouse).
- Mobile-first 360-390px; breakpoints 768/1200; content max 1200; 8px grid; section padding 64 mobile, 96-128 desktop.
- Type: one display + one text font, 2 weights each, font-display: swap. h1 40/64, h2 30/44, h3 22/26, body 17/18, small 14. Line-height 1.1 headings, 1.6 body; 60-75 chars per line; touch targets >= 44px.
- Colour: brand + one neutral scale + at most one accent; WCAG AA (4.5:1 body, 3:1 large/controls).
- Motion: 200-400ms ease-out fades and 8-16px slides on entry; all text visible on first paint; prefers-reduced-motion disables animation.
- Imagery: photorealistic or clean typographic/geometric only; WebP/AVIF with set dimensions; lazy-load below the fold; alt text; licences in LICENSES.md.
- Content: sample data only ("Sample [Business]", (555) 555-0100). No fake reviews, ratings, years, stats or logos.
- Budgets: page < 1MB, JS < 50KB, CSS < 60KB, hero image < 200KB; Lighthouse Perf 90+, A11y 95+, LCP < 2.5s, CLS < 0.1.

## Checker

- `node /opt/mute/scripts/design-check.mjs check --dir site/ [--json]` — automatable part (budgets, footer, demo label, alt text, viewport, reduced-motion, no lorem); exit 1 when something fails.
- `node /opt/mute/scripts/design-check.mjs rules [--json]` — list the rules.
- Visual parts (contrast, realism, keyboard slider, no horizontal scroll) still need a browser pass with screenshots at 390 and 1280.
