---
name: changing-mute
description: Change Mute and hand the change over. Use to cut a patch against current main, prove it fails before and passes after, stamp the receipt, pick the tests that need no database, measure on a published build, and leave the names an install depends on alone.
---

# Changing Mute

## Cut the patch against current main

- `git fetch origin main` and branch from `origin/main`. A patch cut against an older main is the
  first thing a reviewer rejects.
- One change per patch. Title it `type(scope): description` (docs/contribute/pull-requests.md, "Write
  the title"), and list the files it changes: a file the title does not name is its own patch
  (AGENTS.md, Rules).
- Format what you touched: `pnpm exec prettier --write <files>`.
- Without push access, hand over a file: `git format-patch -1 --stdout > name.patch`. Prove it lands
  on today's main before sending: read `origin/main` into a temporary index and check the patch
  against it, `GIT_INDEX_FILE=/tmp/idx git read-tree origin/main` then
  `GIT_INDEX_FILE=/tmp/idx git apply --check --cached name.patch`.

## Prove it: fails before, passes after

- A behaviour change carries a test that fails on main and passes with the change (README, "Licence
  and contributions"). Run it both ways and keep both outputs. A test never seen red proves nothing.
- Run the narrowest check that covers the change, and the broader one only when the change is shared
  (AGENTS.md, Validation).
- Docs and media need formatting and links, not application tests or builds (AGENTS.md, Validation).
  On a pull request, `check.yml` skips the root `*.md` files and `docs/**`; the `format` workflow is
  what runs for them.

## Stamp the receipt

- A receipt is what a reviewer can re-run without you: the command, the line it printed, the commit,
  and the CI run or job id when it ran there.
- Keep kinds apart: fixture, UI and live checks are reported separately (AGENTS.md, Validation).
- Copy the shape of docs/measure.md: when (UTC), build or commit, run, number, and what it does not
  prove.
- No command, no receipt.

## Check the commit against the patch, every time

- A commit made through the API can carry fewer files than the patch you applied, and every tool
  involved will report success. Compare the commit's file list against the patch's own list, because
  that is the only list not derived from the thing being checked:
  `grep '^+++ b/' name.patch | sed 's|^+++ b/||' | sort` against
  `gh api repos/Ansygroup/mute/commits/<sha> --jq '.files[].filename' | sort`.
- Do not build the expected list from `git diff --name-only` or `git status --short` in the tree you
  made the commit from. Neither can see a new file the commit failed to add, so the comparison
  reports a match it has not made. That has cost merges tonight; the patch is the source of truth
  for what the change is.

## Tests that need a database, and tests that do not

- A test file that reads `TEST_DATABASE_URL` needs a database; without the variable it skips, and a
  skip is not a pass. Today that is 56 of the 462 files in `tests/`; ask rather than trust the number:
  `rg -l TEST_DATABASE_URL tests | wc -l`.
- A disposable database in one command: `scripts/sandbox-check.sh --db tests/<file>.test.ts`. Never
  point it at a normal local database (AGENTS.md, Rules).
- No database at all: `pnpm test`, `pnpm run typecheck`, `pnpm run lint`. CI gives every shard its own
  Postgres (`.github/workflows/check.yml`, `check-shard`), so the database tests you skip locally are
  the ones CI runs.

## Measure on a published build, not on source

- A number you quote comes from the build a person installs. `release-verify` downloads the published
  installer, installs it, and drives its window with `scripts/first-run-chat-windows.mjs`; the
  artifact it keeps is the evidence.
- Source-tree numbers come from the `measure` workflow (`bash .github/measure/run.sh production`) and
  are labelled as source. docs/measure.md keeps both, and a pass there means the installer worked on
  a runner that already had WSL, not that Windows works.
- A number from your own machine is never a release number.

## Three names an install already depends on

- The data paths `~/.nod-desktop`, `.nod/outputs/`, `.nod/runs/` and `~/.nod/models`: renaming them
  makes an existing install's threads and outputs disappear (docs/nod-name-boundary.md, "Migration").
- The Vault Keychain item `dev.mute.vault`.
- The `mute://open` URL scheme and the `dev.mute.desktop` bundle id: a registered protocol and a
  bundle identity, not strings (DEFERRED-WORK.md, "Remove the environment alias").
- Everything else the old name covers is classified in docs/nod-name-boundary.md as permanent,
  migration or rename. Read it before renaming anything that travels between two processes (AGENTS.md,
  the wire-name rule).
