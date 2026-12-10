---
name: browser-qa
description: Tests website behavior and visual quality in real browsers using Playwright or equivalent automation. Use before delivery, after major UI changes, and for regression testing.
---

# Browser QA

## Test matrix

At minimum, test:

- mobile viewport around 390px
- tablet viewport around 768px
- desktop viewport around 1440px
- one Chromium-based browser and additional engines when project scope requires
- keyboard-only navigation
- reduced-motion preference
- slow network or throttled CPU for critical journeys

## Functional tests

- Navigation and all internal/external links.
- Primary and secondary CTAs.
- Forms: required fields, invalid input, successful submission, server errors.
- Menus, dialogs, tabs, accordions, search, filters, and pagination.
- Authentication and protected routes if present.
- Loading, empty, error, and success states.
- Browser back/forward and refresh behavior.
- No console errors or failed critical requests.

## Visual tests

- Capture screenshots at defined viewports.
- Check overflow, clipping, text wrapping, image crop, spacing, alignment, sticky headers, overlays, and footer.
- Compare against approved reference screenshots/design specs.
- Review motion timing and reduced-motion fallback.

## Playwright guidance

Use role-based locators and user-visible behavior. Prefer deterministic test data and stable test IDs only where needed. Avoid brittle selectors based on CSS classes or DOM position.

## Report format

For each test: ID, page, viewport, steps, expected result, actual result, pass/fail, evidence, severity, and owner. Do not report unrun tests as passed.
