# Merging upstream

Mute is a modified version of [Nod](https://github.com/n8n-io/nod). This file is the policy for keeping Mute close enough to merge, and the numbers it is judged by.

## Where we stand (measured 2026-12-07)

| Measure                                                                | Value                      |
| ---------------------------------------------------------------------- | -------------------------- |
| Commits ahead of the point Mute started from (`4178ac0f`)              | 574                        |
| Upstream commits we do not have                                        | 166                        |
| Files we changed since that point                                      | 1044                       |
| Upstream files changed in the last 11 releases                         | 1216                       |
| Of those, files we also changed                                        | 815 (67%)                  |
| Files that conflict when `nod-v0.10.9` is merged into main, unresolved | 90 (45 in `src/`, 9 tests) |

That last row is the one that matters: upstream cannot be merged in an afternoon, and it gets worse every month it is left alone.

## Policy

1. **Cadence.** Every upstream release, merged within seven days of the tag. If no release lands in a month, the newest upstream `main` is merged instead. The date and the numbers above are updated in this file with each merge.
2. **Who.** The dev lead runs it, on one branch named `upstream/nod-<version>`, cut from `main`. Nothing else is merged into that branch: it carries the upstream merge and the conflict resolutions only, so the conflicts are attributable.
3. **How.** Merge, never rebase: upstream history stays in the repository. Conflicts are resolved in directory groups (docs, web, server, providers, runtime, tests), one commit per group, so a bad group can be reverted alone.
4. **What gets rejected.** A change that edits a file upstream owns where an addition would do the same job. New provider, new contract module, new test file, new capability entry: additions merge cleanly forever. Edits to `src/runtime`, `src/server` and `src/web` cost a conflict on every release. When a change can be an addition, it must be one.
5. **Gate.** The merge branch has to be green on `check` and `compose` before it goes to `main`. If it cannot be green within one working day, the branch is closed, the conflict count is recorded here, and the decision to keep diverging goes to the owner rather than being absorbed silently.
6. **Never.** No upstream merge straight onto `main`, no force push on `main`, no resolving a conflict by deleting the upstream side of a test.

## Recording a merge

Add a row when a merge lands:

| Date       | Upstream ref                                 | Conflicted files | Tests broken | Merged by |
| ---------- | -------------------------------------------- | ---------------- | ------------ | --------- |
| 2026-12-07 | `nod-v0.10.9` (measurement only, not merged) | 90               | not measured | —         |
