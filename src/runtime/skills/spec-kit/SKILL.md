---
name: spec-kit
description: 'Spec-driven development for every new Mute feature: spec (goal, story, acceptance criteria) → plan (steps, files, risks) → tasks (checkboxes) → implement. Idea adapted from github/spec-kit (MIT, https://github.com/github/spec-kit, 153k+ stars); templates are small dependency-free originals.'
---

# spec-kit

Spec-driven development for every new Mute feature: spec (goal, story, acceptance criteria) → plan (steps, files, risks) → tasks (checkboxes) → implement. Idea adapted from github/spec-kit (MIT, https://github.com/github/spec-kit, 153k+ stars); templates are small dependency-free originals.

## Usage

- `node /opt/mute/scripts/spec-init.mjs new "feature-name" [--dir specs]` — scaffold spec.md, plan.md, tasks.md in English.
- `node /opt/mute/scripts/spec-init.mjs check --dir specs/اسم-الميزة [--json]` — verify the folder is complete before building.
- Workflow: fill the spec first, get the acceptance criteria right, then implement against tasks.md. No feature without a spec folder.
