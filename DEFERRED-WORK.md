# Deferred work

Changes that are decided but not done yet, so they stay decisions rather than oversights.

## Rename the environment variables

The `NOD_*` settings in `.env.example` (109 distinct names, for example `NOD_VAULT_KEY`, `NOD_DATA_ROOT`, `NOD_SERVER_TOKEN`) and the identifiers they feed still carry the upstream name: the `dev.nod.vault` Keychain item, the `nod-local-workspace` and `nod-browser` containers, the `nod://open` protocol, the `nod-v*` release tags, and `nod.n8n.io`.

Renaming any of them breaks an existing `.env`, an existing data folder, or an installed app that registers the protocol, so it needs its own change with a migration path: read the old name, warn once, write the new one. Until then, documentation uses the names that the code actually reads.

## Desktop releases and signing

There is no published desktop build, and no signing identity of this project's own. The release guide in `docs/src/content/docs/contribute/desktop-releases.mdx` describes the upstream release process; none of it runs for this repository yet.

## The installer scripts download upstream releases

`deployment/release/install.sh` and `deployment/release/install.ps1` fetch
`https://github.com/n8n-io/nod/releases`, so anyone running them installs the
upstream build rather than this one. They stay as they are until this
repository publishes its own releases: pointing them at `Ansygroup/mute` now
would make both scripts fail for everyone instead of installing the wrong
build. Moving them is part of the first release, not before it.

A link change alone cannot work: `install.sh` pins n8n's signing certificate
(`certificate='82e4c9de…1e2d'`, checked against the app and against
`signing.certificateSha256` in the release manifest), and `install.ps1` matches
the download URL against a regular expression containing `n8n-io/nod` and
requires `signing.mode` to be `artifact-signing`. Both also carry an
`internal.users.n8n.cloud` webhook as the update source. The scripts need a
published release, a signing identity of this project's own and an updated
pinned certificate before any of those strings can change.

## The initiative layer's separate queue (design D2) - landed

D2 shipped: `initiative-drain` is its own queue with its own worker at `localConcurrency: 1`,
`claimTurns(threadId, lane)` keeps each lane to its own turns, and the ordering is proved by
`tests/initiative-queue-live.test.ts` in the `check-live` job - two real queues, two real workers, an
initiative job sent first and an owner job answered first. The queue and its worker are created only
when `MUTE_INITIATIVE` is on, so the switch the owner holds is still the only thing between this code
and a running loop.
