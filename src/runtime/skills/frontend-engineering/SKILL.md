---
name: frontend-engineering
description: Implements maintainable, responsive, production-grade frontend websites using semantic HTML, modern CSS, TypeScript, React, and Next.js where appropriate. Use after UX and visual specifications are approved.
---

# Frontend Engineering

## Architecture

- Choose the simplest stack that meets requirements.
- For React projects, prefer TypeScript and a supported React/Next.js architecture.
- Separate route/page composition, reusable components, data access, and styling.
- Use server rendering or static generation where beneficial; add client components only for interactivity.
- Keep component APIs small and explicit.
- Use design tokens and avoid scattered magic values.
- Avoid unnecessary dependencies and excessive client-side JavaScript.
- Keep content and metadata maintainable.

## Implementation sequence

1. Inspect the existing repository and package manager before changing files.
2. Read project instructions and existing conventions.
3. Define routes, shared layout, tokens, and component inventory.
4. Implement semantic structure and responsive layout.
5. Add functional behavior and state handling.
6. Add motion only after static layout and interaction work.
7. Add metadata, structured data, and error states.
8. Run lint, type checks, tests, production build, and browser checks.

## Engineering rules

- Use semantic elements (`header`, `nav`, `main`, `section`, `footer`, `button`, `a`, `form`) appropriately.
- Use buttons for actions and links for navigation.
- Never use clickable `div` elements when a native control fits.
- Avoid invalid nesting and inaccessible custom controls.
- Handle loading, empty, error, success, and disabled states.
- Validate user input on server and client where appropriate.
- Do not put secrets in client bundles or public environment variables.
- Use optimized responsive images and explicit dimensions/aspect ratios.
- Use stable keys and avoid unnecessary re-renders.
- Do not claim integration works until tested against the real service or a clearly identified mock.

## Stack selection

- Next.js: multi-route, SEO-sensitive React sites and full-stack web apps.
- Vite + React: client-heavy apps or simpler frontend deployments.
- CSS Modules: scoped bespoke styling.
- Tailwind: rapid tokenized utility styling when the project benefits.
- shadcn/ui: source for accessible component primitives; customize visual design.
- Avoid forcing Rust, Python, databases, or microservices into a project that does not need them.
