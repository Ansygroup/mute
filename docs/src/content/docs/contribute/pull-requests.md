---
title: Pull requests
description: Title a pull request, prepare it for review, get it merged and understand how Dependabot updates merge on their own.
sidebar:
  order: 4
---

This page explains how to title and prepare a pull request, how it gets reviewed and merged, and how dependency updates flow in.

## Write the title

Every pull request title follows [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/): `type(scope): description`. The scope is optional. Add `!` before the colon for a breaking change. The **Conventional PR title** check fails any other title.

| Title                                    | What it says                    |
| ---------------------------------------- | ------------------------------- |
| `fix(backend): handle a missing session` | A bug fix in the backend        |
| `feat(web): add keyboard controls`       | A new feature in the web client |
| `docs: explain the browser tabs`         | A docs change with no scope     |
| `feat(api)!: remove the old route`       | A breaking change               |

Use one of these types:

| Type                   | Use it for                                  |
| ---------------------- | ------------------------------------------- |
| `feat`                 | A new feature                               |
| `fix`                  | A bug fix                                   |
| `perf`                 | A performance improvement                   |
| `refactor`             | A code change that doesn't change behaviour |
| `docs`                 | Documentation only                          |
| `test`                 | Tests only                                  |
| `build`, `ci`, `chore` | Build tooling, CI workflows and maintenance |
| `style`                | Formatting only                             |
| `revert`               | Undoing an earlier change                   |

The title matters beyond the check. Desktop release notes group merged changes by type.

## Prepare the pull request

- **Keep it focused** on one change, and fill in the template. Before you merge, list the files the pull request changes and compare them with its title: a change that touches files the title does not name is split into its own pull request.
- **Explain why** the change is needed and how you tested it. Add screenshots or a short video for UI changes. For a new feature, make a [feature video](/contribute/feature-videos/).
- **Call out safety-sensitive changes.** Changes to approvals, the trust check, Vault, sign-in, the sandbox or owner isolation get a closer review and need tests.
- **Keep secrets out.** No keys, credentials, real accounts or private content in code, tests, logs or screenshots.
- **Follow the existing style.** Mute's code has no comments or JSDoc, and its docs use short, plain sentences.

The template's checklist asks you to review the change, take responsibility for it, and list the checks that apply. That applies whether you or a coding agent wrote it. Documentation and media changes do not need application tests or builds. See [Checks and tests](/contribute/checks-and-tests/) to choose the checks.

## The receipt the gate checks

`gates` refuses a body with no evidence, and it compares the evidence with the tree it is about to merge. Two lines say what you ran and what you tried. A `receipt` block says what the evidence rests on:

```receipt
{
  "tree": "83f0459ade40283c63c35478b69600ae0464351c",
  "platform": "linux-x64",
  "evidence": { "from": "source" },
  "files": [{ "path": "scripts/release-notes.mjs", "sha256": "6f1c…" }],
  "tests": ["tests/release-notes.test.ts"]
}
```

- `tree` is the commit you had checked out when the numbers were produced.
- `platform` is where they were produced: `linux-x64`, `win32-x64`, `darwin-arm64`, `darwin-x64`, or `any` for evidence that holds everywhere.
- `evidence.from` is `source` for a run on a checkout, or `release` with the tag the number was read from, such as `mute-v0.10.26`.
- `files` is every file the evidence rests on, each with its sha256.
- `tests` is the test files the evidence rests on.

The gate recomputes those digests in the tree being merged, and it asks git whether the commit the receipt names is in that pull request's history. A file that moved since is refused by name with both digests; a commit from another line of work is refused with both commits. That second check is the one that matters: a receipt measured 42 commits behind passes every digest check whenever those files happened not to move.

The requirement starts at the commit that adds it. A pull request whose base tree does not carry this gate yet is exempt, and the log names the base it judged; anything merging onto a tree that has the gate must carry a receipt. There is no date and no switch to drift.

Print the block from the tree you measured on, and paste it into the body:

```sh title="Terminal"
node --experimental-transform-types scripts/pr-evidence.ts write \
  --files scripts/release-notes.mjs \
  --tests tests/release-notes.test.ts
```

A number read off a published build adds `--from release --release mute-v0.10.26`. The gate prints the receipt's assumptions in the job log, so a person reading it sees which tree, platform and source the numbers rest on. A Dependabot update carries no receipt: its evidence is its lockfile diff and the checks that run on it.

The gate in CI checks that every test the receipt names exists in the tree; it does not run them, because `gates` installs nothing and the suite in `check` runs them. `--run-tests` runs them on a checkout that has its dependencies, which is what the merge queue does before it pushes.

## Review and merge

```mermaid
flowchart LR
  open([Open the PR]):::accent --> ci[CI and<br/>title check]
  ci --> review[Maintainer<br/>review]
  review --> merge[Squash merge<br/>to main]:::go
  merge --> after[Next desktop release<br/>or server update]:::muted
```

- Workflows from first-time contributors start after a maintainer approves them.
- A maintainer reviews every change.
- Use a squash merge for a normal pull request. Merge commits are also allowed. Rebase merges are turned off.
- Keep the pull request title as the commit title when you merge.

:::note[For maintainers]
Require **Conventional PR title** in the status checks for `main`. In the merge settings, use the pull request title and a blank body for both squash merges and merge commits. In the Actions settings, keep the default workflow permissions read-only; every workflow declares the permissions it needs.
:::

## From merge to release

Merging does not update a running install. A desktop build ships only when a `mute-v*` tag is pushed, and the app updates itself from this repository's [releases](https://github.com/Ansygroup/mute/releases). A source install picks up a change when its owner pulls and restarts, and a self-hosted server follows the [server update procedure](/deploy/server-operations/).

## Dependency updates

[Dependabot](https://github.com/Ansygroup/mute/blob/main/.github/dependabot.yml) checks for updates every Monday at 06:00 Europe/Lisbon. It covers npm packages in the app, the desktop app and the docs site, GitHub Actions, Dockerfiles and Compose images.

| Rule       | What it does                                                                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cooldown   | A version update waits until the release is at least three days old. Security updates don't wait.                                                                            |
| Grouping   | Related npm packages update together, such as Pi, Tiptap, the chat SDK, React and Tailwind. Patch and minor updates to one Docker image share a pull request across folders. |
| Limits     | Up to 10 open version-update pull requests per ecosystem. Security updates have a separate limit set by GitHub.                                                              |
| Auto-merge | Verified patch and minor updates merge on their own once required checks pass. Every dependency in a group must qualify.                                                     |

```mermaid
flowchart TD
  pr[Dependabot PR] --> kind{{Patch or minor,<br/>stable 1.0 or later?}}
  kind -- no --> manual[Manual review]:::stop
  kind -- yes --> checks{{Required checks pass?}}
  checks -- no --> open[Stays open]:::muted
  checks -- yes --> merge[Approve and<br/>squash-merge]:::go
  merge --> main[Run CI on main]
```

Major updates, pre-1.0 npm versions, npm prereleases and unclassified updates always wait for a person. So do GitHub Actions updates, because they change workflow files. A passing CI run lowers the risk of an update, but it doesn't guarantee compatibility.

The [merge workflow](https://github.com/Ansygroup/mute/blob/main/.github/workflows/dependabot-auto-merge.yml) never checks out pull request code. It binds the approval and merge to one signed Dependabot commit and waits up to 60 minutes for checks. If checks fail or the commit changes, the pull request stays open. After you fix or rerun CI, rerun the merge workflow if needed.

GitHub doesn't trigger workflows from a merge made with `GITHUB_TOKEN`, so the workflow starts CI on `main` itself. It validates the merged source; it does not deploy the docs or update running servers. If the dispatch fails, rerun CI on `main` by hand.

<details>
<summary>Repository settings auto-merge needs</summary>

- `Checks, tests and build`, `Secret scanning` and `Conventional PR title` are required on `main`, and the branch must be up to date.
- `main` requires one approving review.
- GitHub Actions is allowed to approve pull requests. Its approval satisfies the one-review rule.
- The `auto-merge` job itself isn't a required check, because it waits for the required checks.

</details>

:::caution[Not every pin is covered]
Dependabot doesn't update Python packages installed inline in Dockerfiles, tools downloaded by pinned workflow commands, or the desktop runtime's custom build lock. Update those by hand. It also skips `@composio/client`, which must match the exact version `@composio/core` depends on: change both together.
:::

## Related resources

- [Contribute to Mute](/contribute/)
- [Checks and tests](/contribute/checks-and-tests/)
- [Write docs](/contribute/write-docs/)
