---
name: motion-engineering
description: Plans and implements balanced, polished, accessible web animation using CSS, Motion for React, or GSAP when justified. Use for transitions, micro-interactions, scroll reveals, page transitions, and storytelling.
---

# Motion Engineering — Balanced Profile

## Motion principles

Motion must serve at least one purpose:

- feedback (confirm an interaction)
- hierarchy (direct attention)
- continuity (explain a state or spatial change)
- storytelling (support a meaningful sequence)
- affordance (show how something behaves)

Default to subtle, quick, coherent movement. Do not animate every element.

## Choose the lightest tool

1. CSS transitions/animations for simple hover, focus, and state changes.
2. Web Animations API or native browser capabilities when appropriate.
3. Motion for React for component and layout transitions in React.
4. GSAP for complex timelines, precise sequencing, or advanced scroll choreography.
5. WebGL/Three.js only for a meaningful 3D requirement.

Do not load multiple animation libraries without a clear need. Avoid running Lenis and custom scroll handlers unless tested for accessibility, browser behavior, and performance.

## Implementation rules

- Prefer `transform` and `opacity` for animation.
- Avoid animating layout-heavy properties (`top`, `left`, `width`, `height`) unless necessary.
- Keep durations and easing consistent through tokens.
- Avoid scroll hijacking and forced scroll snapping.
- Do not make essential content appear only after animation.
- Support `prefers-reduced-motion: reduce`; provide a meaningful static state.
- Ensure keyboard focus is never hidden by animated overlays.
- Stop or simplify offscreen and background animations.
- Avoid continuous animation that drains battery or distracts.
- Test on lower-powered mobile hardware.

## Suggested motion language

- Micro-interactions: 120–220ms.
- Small entrances: 180–360ms.
- Large transitions: 300–600ms, only when content warrants it.
- Use restrained easing; avoid spring overshoot on serious business sites.
  These are starting ranges, not rigid laws.

## Motion inventory

For each animation document: trigger, purpose, target, duration, easing, reduced-motion fallback, performance risk, and test.

## QA

Test pointer, touch, keyboard, reduced-motion setting, slow device, page load, and scroll behavior. Confirm no content flicker, layout shift, stuck scroll, or focus loss.
