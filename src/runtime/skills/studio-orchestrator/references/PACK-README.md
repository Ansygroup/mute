# INSTINCT Web Design Engineering Studio

Version: 1.0.0  
Profile: Adaptive Art Direction + Balanced Motion  
Purpose: A portable Agent Skills library for planning, designing, implementing, testing, and optimizing modern production websites.

## What is included

- `studio-orchestrator`: routes work through the right specialist skills.
- `creative-direction`: selects a distinctive visual direction for each client.
- `ux-information-architecture`: research, journeys, sitemap, and wireframes.
- `premium-visual-design`: visual systems, typography, composition, and responsive layouts.
- `motion-engineering`: purposeful, accessible, performant motion.
- `frontend-engineering`: implementation architecture and component quality.
- `threejs-webgl`: optional 3D and WebGL experiences.
- `content-and-conversion`: content hierarchy, messaging, and conversion UX.
- `seo-geo-aeo`: technical SEO, structured data, and answer/search visibility.
- `performance-core-web-vitals`: performance budgets and Core Web Vitals.
- `accessibility-quality`: accessibility and inclusive interaction.
- `browser-qa`: browser-based functional and visual verification.
- `security-review`: frontend security and dependency review.
- `references/`: source catalogue, acceptance criteria, and project intake template.

## Compatibility note for Instinct

This package uses the open Agent Skills folder convention: each skill is a directory containing a `SKILL.md` with YAML frontmatter. This is portable, but it does **not** prove that every Instinct workspace automatically discovers this format.

1. Upload/extract the folder into a location Instinct can read.
2. Configure the agent to read `studio-orchestrator/SKILL.md` as its primary instruction.
3. Expose the specialist folders as reference files or skills using the import mechanism available in your Instinct workspace.
4. If Instinct does not execute local shell commands, have it return exact commands for an operator to run.
5. Run the smoke test in `references/INSTINCT-INTEGRATION.md`.

## Recommended stack (choose per project, do not force)

- React / Next.js for React-based production web apps.
- TypeScript for application code.
- Tailwind CSS or CSS Modules depending on the design system.
- shadcn/ui as an optional component source, not a visual template.
- Motion for React for component-level transitions.
- GSAP for complex timeline and scroll choreography when justified.
- Three.js / React Three Fiber only for a clear product or brand reason.
- Playwright for browser automation and end-to-end tests.
- Lighthouse / PageSpeed Insights and real-user monitoring for performance.

## Operating principles

- Research before design; design before implementation.
- Never clone a reference website. Extract principles and create an original direction.
- Do not add motion, 3D, libraries, or complexity without a user or business benefit.
- Prefer semantic HTML and modern browser capabilities.
- Verify current API usage against official documentation before implementation.
- Never claim a page, form, integration, SEO result, or deployment works without testing it.
- Keep secrets out of client code and repositories.
- Ask for approval before purchases, public launches, sending customer communications, or destructive actions.

## Start here

Read `studio-orchestrator/SKILL.md`, then `references/PROJECT-INTAKE.md`.
