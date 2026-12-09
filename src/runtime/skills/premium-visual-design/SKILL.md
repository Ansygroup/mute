---
name: premium-visual-design
description: Designs polished, original, responsive website interfaces with strong typography, grids, color systems, imagery, reusable components, and clear visual hierarchy. Use for landing pages, marketing sites, corporate sites, commerce, and product UI.
---

# Premium Visual Design

## Design system first

Define tokens before styling:

- color roles (canvas, surface, text, muted, border, primary, accent, success, warning, danger)
- typography families, weights, fluid scale, line heights, and measure
- spacing scale and section rhythm
- content widths and responsive grid
- radii, borders, shadows, focus rings
- breakpoints based on content, not device brand names
- component states: default, hover, focus-visible, active, disabled, loading, error

Use CSS custom properties. Prefer modern CSS such as Grid, Flexbox, `clamp()`, container queries, logical properties, and `:focus-visible` where supported. Verify current browser guidance before adopting newer APIs.

## Composition

- Establish a clear first-screen hierarchy: what it is, who it helps, why it matters, and what to do next.
- Use a strong headline, supporting copy, and one dominant primary CTA.
- Balance text, whitespace, and imagery.
- Use real product imagery or accurate interface mockups; do not fabricate product functionality.
- Use consistent alignment and a deliberate grid.
- Keep body text comfortable to read and line lengths controlled.
- Design mobile as a first-class composition.
- Use a coherent icon family; do not mix unrelated icon styles.

## Avoid

- Generic gradient blobs and glass cards without brand rationale.
- Excessive rounded cards and identical section patterns.
- Tiny low-contrast text.
- Random font combinations.
- Huge hero areas that hide the value proposition.
- Decorative elements that compete with the CTA.
- Copying gallery references pixel-for-pixel.

## Review

Inspect at 360px, 390px, 768px, 1024px, and wide desktop (or representative project breakpoints). Check content overflow, image crops, heading wraps, navigation, touch targets, and footer layout.
