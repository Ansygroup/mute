---
name: reflect
description: 'Self-critique loop for anything the agent writes: draft, run the mechanical checks, revise, re-check. Idea adapted from the MIT-licensed Reflexion project (https://github.com/noahshinn/reflexion, 3.4k+ stars); the checks are a small dependency-free implementation, not copied code.'
---

# reflect

Self-critique loop for anything the agent writes: draft, run the mechanical checks, revise, re-check. Idea adapted from the MIT-licensed Reflexion project (https://github.com/noahshinn/reflexion, 3.4k+ stars); the checks are a small dependency-free implementation, not copied code.

## Usage

- `node /opt/mute/scripts/reflect.mjs check --file draft.txt [--min-words N] [--json]` — list what fails (heading, length, sources, filler, paragraph length) in Arabic; exit 1 when anything fails.
- `node /opt/mute/scripts/reflect.mjs rubric [--json]` — show the checklist.
- Loop: write the draft to a file, run check, fix what fails, re-run until it passes. Use before publishing blog posts or longer user-facing text.
