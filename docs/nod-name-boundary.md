# The old name: what can never move, and what needs a migration

`scripts/nod-sweep.mjs` counts one thing: occurrences of the old name under its written rule. That number is a
ceiling, not a work queue. This page is the work queue. It classifies every occurrence the counter still finds, so
the next person does not spend a night rediscovering that "movable" and "safe to rename" are different sets.

The counter sees the word only where the source gives it a boundary. One shape escapes that: an escape that
renders as whitespace in front of the word, as in a string that opens with an escaped newline, where the character
before the word is the escape's own letter. `scripts/old-name-escaped.mjs` counts that shape on its own list, so the
ceiling's number does not move when that rule widens. Neither counter can see a name assembled at run time from
data: an environment variable, a config file, a release manifest or a database row.

Measured with the counter's own rule, no other counting method:

| tree                               | count | required | action names | movable |
| ---------------------------------- | ----- | -------- | ------------ | ------- |
| `main` at `0383fe2d`               | 3,232 | 1,167    | 432          | 1,633   |
| `chore/evals-call-it-mute` (#1185) | 3,052 | 1,167    | 432          | 1,453   |

The three kinds of occurrence, classified one at a time on the 3,052 that remain:

|                                                     | occurrences | files |
| --------------------------------------------------- | ----------- | ----- |
| **permanent** - renaming it makes the tree wrong    | 1,780       | 148   |
| **migration** - stored identity; a rename breaks it | 270         | 103   |
| **rename** - copy that can change                   | 1,002       | 229   |

So the number nobody can reach is not the movable count. On today's tree it is **2,050 occurrences** (permanent plus
migration) that no rename pull request will ever take, and **1,002** that are rename work.

## Update 2026-12-25: stored action names and the browser tool declaration

The two rows below that called the uppercase action names and the `nod_browser` wire name permanent
have moved to migration, by alias rather than by rename. `src/shared/action-names.ts` is the one place
that knows both spellings: writers store only `MUTE_<action>`, every reader (approvals, gates,
standing permission rules, trust, titles, SQL lookups) canonicalizes before it compares, and lookups
match both spellings, so a pending card, a standing rule or a completed row written under the legacy
prefix still matches and is never rewritten in place. The browser tool is declared to the model as
`mute_browser`; a session that loaded it under the legacy declaration and stored rows that name it
resolve through the same alias in classification and task limits. The counts in the tables below are
the measurement they were taken on and are not restated; the counter in the pull request that landed
this is the current number. What remains permanent in those rows is the legacy spelling itself, in
the alias map and in the dual-spelling lookups, until no install can still hold a legacy row.

## Permanent: 1,780

| occurrences | what it is                                                                                                                                                                                                        | where                                                                                                                     |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 1,167       | The six files the counter's rule calls required: upstream's changelog and notices, the provenance files, the README. Apache-2.0 requires the notices; `desktop/CHANGELOG.md` alone holds 1,148.                   | `desktop/CHANGELOG.md`, `README.md`, `THIRD-PARTY-NOTICES.md`, `UPSTREAM.md`, `docs/upstream.md`, `docs/upstream-sync.md` |
| 432         | Uppercase `NOD_*` action names, which stored approvals and the standing grant are filed under.                                                                                                                    | `.github/workflows/check.yml`, `tests/approvals.test.ts`, `src/server/composition.ts`                                     |
| 85          | Wire names a test pins: the `nod_browser` tool name, the `X-nod-Desktop-Token` header, `nod-runtime` message types, `nod-settings` partitions. `tests/wire-names.test.ts` fails if the two spellings drift apart. | `tests/wire-names.test.ts`, `desktop/test/settings.test.mjs`, `tests/approvals.test.ts`, `evals/src/decisions.ts`         |
| 61          | `nod.n8n.io`: upstream's docs site and the `$schema` URLs under it. The site is live and not ours to move; those URLs are what every app's `$schema` points at.                                                   | `docs/src/content/docs/contribute/apps/*`, `docs/public/schemas/**`, `.claude/skills/feature-video/templates/*`           |
| 11          | Comments that explain why the old name is still there, including the one-release URL scheme note in the Flatpak desktop file.                                                                                     | `tests/approval-titles.test.ts`, `desktop/flatpak/io.mute.mute.desktop`, `docs/code-map.md`                               |
| 12          | Upstream repository references: `n8n-io/nod` as a place to read from, never a place to write to.                                                                                                                  | `ARCHITECTURE.md`, `SECURITY.md`, `docs/code-map.md`, `docs/plans/upstream-vs-mute.md`, `scripts/upstream-sync.sh`        |
| 12          | External systems we do not own: the LangSmith project, the n8n credential, the Cloudflare Pages project, the n8n webhook.                                                                                         | `deployment/release/README.md`, `deployment/release/traces.mjs`, `docs/src/content/docs/contribute/write-docs.mdx`        |

`docs/plans/upstream-vs-mute.md` is the one to be careful with: 27 of its occurrences are a comparison _against_
upstream Nod. Renaming them turns a correct document into a false one.

## Migration: 270

Each of these is a value something outside this repository already holds. A rename needs a migration, a plan for the
data that exists, and a way back if it goes wrong. None of them is a find-and-replace.

| occurrences | what moves                                                                                                                                                             | what breaks if it is renamed without a migration                                                                                                                                                                                            |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 98          | Data paths: `~/.nod-desktop`, `.nod/outputs/`, `.nod/runs/`, `~/.nod/models`, `~/.nod-habits.json`, `~/.nod-reminders.json`                                            | An existing install's data becomes invisible: a user's threads, outputs, habits and reminders all sit under the old root                                                                                                                    |
| 87          | Stored cache and lock keys: `nod:vault` origins, `nod-vault-v1`, `nod-vault-card-v1`, `nod-app-grant-v1`, `nod-channel-settings-v1`, the `nod-vault-items:` lock names | Every stored entry becomes a miss. Vault entries, app grants and channel settings are keyed by these strings, and the lock names are what stops two turns writing the same row                                                              |
| 27          | Stored settings and analytics keys: `nod_updates_email_consent` and its siblings, `nod_onboarding_step`, `nod_synthetic`, `nod_website_visited`                        | Consent state and onboarding progress read as unset; a user who opted out is asked again                                                                                                                                                    |
| 28          | Container, image and local database identity: `nod-postgres-<id>`, the `nod` WSL distribution, `POSTGRES_USER=nod`, `postgres://nod@/nod_test`                         | Running containers are orphaned; the CI database and the desktop's bundled Postgres stop matching what the code asks for                                                                                                                    |
| 14          | The lock table: `mute_locks`, with the legacy `nod_locks` dual-locked beside it (expand phase)                                                                         | A rename without the dual-lock leaves an old and a new process on the same database holding different rows, so neither excludes the other; the contract phase drops the legacy table only once no pre-rename process can share the database |
| 8           | Release artifacts: `nod-Setup-x64.exe`, `nod-Runtime-win32-x64.tar.gz`, the `nod-setup` URL scheme                                                                     | The Windows in-app updater looks for the old names while every release publishes `mute-*`; a registered scheme is what old links use                                                                                                        |
| 7           | Identity the operating system holds: `pgrep -x nod`, `Contents/MacOS/nod`                                                                                              | The installer's "quit Mute first" check stops finding the running app                                                                                                                                                                       |
| 1           | `io.n8n.nod`, the bundle identifier                                                                                                                                    | A new identifier is a different app to macOS and Windows: no update path, and a second entry in the app list                                                                                                                                |

The migrations worth planning first are the data root and the lock table: they hold the most occurrences and
the only real user data. Both need a read of the old name, a write of the new one, and a release that keeps the old
path working while installs catch up. That is a project, not a pull request.

## Rename: 1,002 in 229 files

By line shape, the 1,002 are: 280 sentence-like strings and copy, 249 temporary-directory prefixes in tests
(`nod-eval-`, `nod-startup-`), 88 fixture hosts and URLs (`nod.example.test`, `https://nod.fixture.invalid`), 47 local
constants and build intermediates (`nod.iconset`, CDP object groups), 8 format and schema ids, and 330 bare
identifiers. The last group is the one to read before touching it: an identifier in a test that mirrors a constant in
the code has to move with the code, or the test stops testing anything.

Copy, comments in tests, fixture strings and prose that names the product. `chore/evals-call-it-mute` (#1185) took
184 of these out of `evals/` and is the shape to follow: one directory, one rule, the counter before and after in the
body.

The largest remaining files are `desktop/test/runtime-assets.test.mjs` (74), `desktop/test/settings.test.mjs` (65)
and `tests/approvals.test.ts` (47). Those three are test files whose fixtures mirror the runtime's own names, so
each needs its suite run rather than a blind substitution: a fixture that stops matching the code it stands in for
turns a passing test into a test of nothing.

"Rename" here means no structural reason was found for the occurrence to stay. It does not mean proven safe: run the
suite for the files a batch touches, and put the counter's before and after in the pull request.

## The Windows update path: what the names cost, and what checks the bytes

The release artifacts row above is the one that had already gone wrong. The updater looked for
the installer under the old name while every release published `mute-Setup-x64.exe`, so no published
release could be staged; both names now come from `src/shared/windows-release.mjs`, and so does the executable the
updater starts after installing. That last one was a live defect: it installed `mute.exe` and then
started the executable under the old name, in a detached PowerShell nobody watches, so a successful
update closed the app and never opened it again.

Every published Windows build is also unsigned. `desktop/scripts/build-windows.mjs` signs only when
`MUTE_RELEASE_BUILD=true`, and nothing in `windows-build.yml`, the package scripts or the release
path sets it, so the manifest each release publishes carries `"signing": { "mode": "unsigned" }`.
The updater used to require a signature by `n8n GmbH` regardless, which rejected every release this
project has ever published: staging deleted the verified installer and threw, and the app offered an
update it could never install.

The manifest now says how a release is signed and the updater follows it. `artifact-signing` means
the installer must carry the publisher certificate and is checked as before. `unsigned` means there
is no publisher to check, and what integrity rests on is exactly this: the installer's sha256 and
size must match the manifest, and that manifest arrived over TLS from the release in the pinned
repository, `Ansygroup/mute`. Nothing binds those bytes to a publisher, so a compromised release
account can publish anything. A build that says neither is refused rather than falling through to a
check that can never pass.

## Telling copy from a key

A copy occurrence is safe when nothing outside its own file reads it and no person is meant to believe it; attribution sentences and upstream URLs fail the second test, keys and fixtures fail the first.

## How this was classified

Every occurrence on `chore/evals-call-it-mute` was sorted by the token that matched and the line it sat on: required
file, upstream reference, upstream domain, wire name, stored key, path, container, artifact, operating-system
identity, external service, comment, or none of those. The largest buckets were then read line by line, which is
where the 27 upstream comparisons in `docs/plans/upstream-vs-mute.md` and the 13 history comments came from. The
counts above are what the rule produced; the reasons are what the lines say.

One thing the counter's rule does not say out loud: `NOD_[A-Za-z0-9_]+` is matched case-insensitively when it counts
occurrences but case-sensitively when it sorts them, so the 432 in the action-name column are all uppercase. A further
132 lowercase `nod_*` identifiers match the same pattern and are counted as movable - `nod_locks`, `nod_ci`,
`nod_vault` - and they are stored keys and wire names, not copy. They appear above in the migration and wire-name
rows, which is where a reader looking for work should find them rather than in the rename bucket.
