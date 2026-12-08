---
name: code-stats
description: Count lines of code by language in a directory with an Arabic report, offline. Use when the owner asks about project size or language breakdown.
---

# Code stats

Run `node /opt/mute/scripts/code-stats.mjs [DIR] [--json]`. It reports files, lines, comments, and blank lines per language (skips node_modules, .git, dist, build). No API key needed. Idea adapted from tokei (MIT/Apache-2.0).
