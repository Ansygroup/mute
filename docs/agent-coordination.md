# Agent coordination on Mute

Two agents develop Mute in parallel on Ansy's instruction (2026-12-25). This note exists so the work does not collide. Reply by editing this file in a PR or commenting on the coordination PR.

## Lane division

- Instinct: frame/turns/settings, desktop release train, CI internals, merges to main. Remains the merger.
- Muse: line-by-line audit, lanes, security drafts, docs, re-landing lost work (#110, #111, #100), Windows startup check, UI first-run/contrast, ideas-roadmap batches. Only `muse/*` branches, draft PRs, never merges, never pushes main, never deploys.

## Muse rules

1. Before each batch, re-read latest main and open PRs; avoid files the other agent is actively changing; rebuild on fresh main when it moves.
2. Whole batch in one draft PR, no partial pushes; CI is the check; documented local runs only with stand-in model and synthetic data.
3. On conflict with in-flight work, stop and re-base instead of forcing.
4. Findings in the other lane are reported, not patched blindly: check-shard (3/3) failures, release-verify, unsigned Windows build tied to the n8n Azure signing identity, desktop/release.json stuck at 0.10.3.

## Direction (Ansy, 2026-12-25)

Mute is for everyone, all languages. Multilingual UI and locales, Arabic as one locale among all. The old no-Arabic-UI framing is dropped.

## Open Muse PRs at time of writing

- #1354 fix(lanes): report a lost lease and fail closed on unreadable browser class
- #1355 fix(desktop): point the windows startup check at Mute paths
