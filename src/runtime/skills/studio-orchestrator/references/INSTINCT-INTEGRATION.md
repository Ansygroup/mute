# Instinct Integration Guide

This guide is intentionally adapter-neutral because Instinct workspace capabilities and skill discovery paths can differ by account, version, and deployment.

## Option A — Instinct supports Agent Skills folders

1. Extract this package into the workspace's approved skills directory.
2. Register the skill folders using Instinct's documented skill/import interface.
3. Set `studio-orchestrator` as the default website-project orchestrator.
4. Make specialist skills discoverable on demand.
5. Enable repository, terminal, browser, and file tools only where the agent actually has permission.
6. Run the smoke test below.

## Option B — Instinct only accepts prompt/instruction text

1. Paste `studio-orchestrator/SKILL.md` into the agent's main instruction area (omit YAML frontmatter if the UI rejects it).
2. Upload specialist `SKILL.md` files as knowledge/reference documents.
3. Add `references/SOURCE-CATALOG.md` and `references/ACCEPTANCE-CRITERIA.md`.
4. Tell the agent to read the relevant specialist file before each phase.
5. Do not claim that skills are executable tools if they are only uploaded documents.

## Optional external tooling

Only if Instinct can run shell commands and the user authorizes installation:

```bash
# Install the Google Chrome modern web guidance skill pack using Vercel Skills CLI
npx skills add GoogleChrome/modern-web-guidance

# Or use the project's own supported installer:
npx modern-web-guidance@latest install
```

The second command may require Node.js 22 or later. Confirm current prerequisites in the upstream repository before running. Do not run both installers blindly or install duplicate copies.

For a project that uses Playwright:

```bash
npm init playwright@latest
```

Use the package manager and version already selected by the project if it exists.

## Smoke test prompt

"Create a responsive 3-page website for a fictional independent architecture studio. First produce intake assumptions, creative direction, sitemap, wireframe outline, design tokens, motion inventory, and stack recommendation. Then implement the homepage and one service page only. Use no fabricated testimonials or awards. Run build/type/lint checks and Playwright tests at mobile and desktop sizes. Respect reduced motion. Report every test as passed, failed, or not run. Do not deploy or purchase anything."

## Expected smoke-test evidence

- Skill routing and phase order.
- Design rationale specific to architecture.
- Mobile and desktop screenshots.
- Functional navigation and CTA.
- Reduced-motion behavior.
- Build and test output.
- Clear disclosure of any tool or permission limitation.
