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

## The initiative layer's separate queue (design D2)

D1 landed: a reserved slice of ten model calls a day, admitted in one statement, and a digest that
shows the queue when the slice is spent. D2 does not exist yet, and it is parked here rather than
half-built, because its own done-when cannot be met by the kind of test the rest of the layer has.

What D2 asks for: initiative turns run on their own pg-boss queue, lower priority than owner turns, so
`localConcurrency: 1` on the `thread-drain` worker (`src/server/thread.ts`) cannot put an initiative
turn in front of a person's message.

**The proof it owes, in the design's own words:** with an initiative turn queued first, an owner
message submitted second is answered first. That is an ordering claim about two real workers and two
real queue rows, and a unit test over a fake queue would assert the thing it was written to assert
rather than show it.

**What the proof needs, and where it stands.** A Postgres with pg-boss, the real `startThreadWorkers`
loop, two queues and a stubbed model that answers without a provider: the shape already exists in
`tests/channel-stream-isolation.test.ts`, which runs the real worker against a real database. So the
environment for it is available to us; what is missing is the work, not the capability. That is why
this is parked as a scheduled item and not reported as blocked.

**Until then,** no initiative turn is ever enqueued: the sweep has a manual route and no timer, and
`MUTE_INITIATIVE` is off, so nothing can reach a queue at all. The ordering risk D2 exists to remove
is therefore not live - which is exactly why the proof has to arrive with the change that makes it
live, not after it.
