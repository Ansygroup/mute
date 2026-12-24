---
name: mute-web
description: Write or change a screen, a card or a component the owner sees in the app. Use for anything under src/web.
---

# Web

`src/web` imports web and shared code only — never `src/server`, never `src/providers`. A screen must
not be able to reach the database, and the build enforces it.

## One surface

A destination is a card on an existing page, not a new route (`ARCHITECTURE.md`, "Add or change a
screen"). A page lives in `src/web/pages`, its route in `src/web/app.tsx`, its entry in
`src/web/lib/navigation.ts`; adding one is a product decision, so it is worth saying out loud in the
pull request.

## What the owner reads

- A fact the owner can act on beats a status word. Say the limit in the words of the thing that is
  limited: the task page says "No network", not "restricted".
- Never render a guess as a fact. A field that can be stale — a browser's last visit, a cached count
  — is not a field to show as the current state.
- Times and numbers go through the app's format helpers (`useDateFormat`, `formatDateTime`), not
  `toLocaleString` at the call site.

## Safety in the browser

Artifact HTML renders only as `srcdoc` in a sandboxed iframe without same-origin and behind a
no-network CSP, never in the app's DOM. No page parsing around the browser beyond the two server
reads named in the sandbox page.

## Before the pull request

- Render it and look at it: a server-rendered HTML check or a screenshot of the real component with a
  fixture. A DOM assertion is not a look.
- `prettier --check` on the files touched, and the app's format helpers rather than inline formatting.
