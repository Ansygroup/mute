---
name: performance-core-web-vitals
description: Measures and improves website loading, responsiveness, visual stability, asset delivery, and Core Web Vitals. Use during implementation and before launch.
---

# Performance Engineering

## Measure first

Use repeatable measurements and record:

- URL and environment
- device/network profile
- test date
- Lighthouse or PageSpeed report
- field data availability (if any)
- LCP, INP, CLS, TTFB, FCP, and total transfer size where available

Do not confuse a single Lighthouse lab run with real-user field performance.

## Current Core Web Vitals targets

At the 75th percentile of real visits:

- LCP: 2.5 seconds or less
- INP: 200 milliseconds or less
- CLS: 0.1 or less

Check current official documentation before reporting thresholds as current.

## Optimization checklist

- Optimize images; use modern formats and responsive `srcset`/`sizes`.
- Set image dimensions or aspect ratio to reduce layout shifts.
- Prioritize the actual LCP resource; avoid lazy-loading the hero image if it is the LCP.
- Lazy-load below-the-fold media.
- Reduce JavaScript and third-party scripts.
- Split code and load noncritical features on demand.
- Use appropriate caching and compression.
- Avoid long main-thread tasks.
- Preload only critical assets; do not preload everything.
- Use fonts efficiently and avoid layout shifts.
- Reduce unnecessary animation and large canvases.
- Measure after each significant change.

## Performance budget

Set project-specific budgets for initial JS, image weight, font weight, and third-party scripts. Budgets should reflect project scope and audience devices; do not invent a universal pass score.
