---
name: changelog-gen
description: Generate a changelog from git history grouped by change type. Use before releases or progress summaries.
---

# changelog-gen

Generate a changelog from git history, grouped by change type (features, fixes, docs, tests, performance, maintenance). Idea adapted from conventional-changelog (ISC, https://github.com/conventional-changelog/conventional-changelog, 8k+ stars); the parser is a small dependency-free implementation.

## Usage

- `node /opt/mute/scripts/changelog-gen.mjs [--since REF] [--json]` — from git log.
- `node /opt/mute/scripts/changelog-gen.mjs --file LOGFILE [--json]` — offline from "hash subject" lines.
- Conventional prefixes (feat:, fix:) group automatically; anything else lands in "Other".
