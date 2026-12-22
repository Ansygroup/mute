# Deferred work

Changes that are decided but not done yet, so they stay decisions rather than oversights.

## Rename the environment variables

The application reads `MUTE_*` as the supported name and still accepts `NOD_*` as a deprecated
alias: `src/shared/env-namespace.mjs` publishes each name under the other on the way in, the
supported name wins when both are set, and an old name prints one warning that names both. No
`NOD_` path was removed.

What still carries the upstream name:

- the deployment layer, which reads its own environment before the app starts: `compose.yaml`, the
  Dockerfiles, `deployment/self-host/` and `scripts/start.mjs`. `NOD_DATA_ROOT`,
  `NOD_POSTGRES_PASSWORD`, `NOD_BROWSER_MEMORY`, `NOD_WORKSPACE_MEMORY`, `NOD_BROWSER_CPUS` and
  `NOD_WORKSPACE_CPUS` keep their old name in `.env` until those files accept `MUTE_` too.
- the identifiers: the `dev.nod.vault` Keychain item, the `nod-local-workspace` and `nod-browser`
  containers, the `nod://open` protocol, the `dev.nod.desktop` bundle id, the `nod` executable and
  the `nodBuild.*` package keys. Each breaks an existing install, data folder or registered
  protocol when it changes, so it needs its own change with a migration path.
- the Linux packages: `desktop/rpm/nod.spec` and `nod-linux-x64.rpm`, which the update feed still
  names, and the `io.n8n.Nod.*` Flatpak manifests beside the `io.mute.mute.*` ones, which
  `desktop/scripts/linux-release.mjs` still builds into `nod-linux-x64.flatpak`. The macOS and
  Windows release assets are `mute-*` and their tags are `mute-v*`.

## Desktop releases and signing

Desktop builds are published on this repository's releases page, Windows x64 only so far:
`mute-Setup-x64.exe`, `mute-Runtime-win32-x64.tar.gz.part1` and `.part2`,
`release-win32-x64.json` and `SHA256SUMS`. They are unsigned - `signing.mode` is `unsigned` and
`deployment/release/signing.txt` is empty.

`install.ps1` installs a published build after checking every file against the SHA-256 hashes in the
release manifest, and says plainly that the build is unsigned and that Windows will warn. Its
certificate checks run only for a release whose manifest names `artifact-signing`, which none does
yet; a signing identity of this project's own, with its certificate hash pinned in `signing.txt`, is
still to come. There is no macOS build, so `install.sh` stops at its lookup with a plain message.

The in-app Windows updater is stricter than the installer: `stageWindowsUpdate` refuses a build that
is not signed by the publisher, so a published unsigned release cannot replace an installed copy.
Until a signing identity exists, an update means downloading the new installer and running it.

## The Windows in-app updater still expects the old asset names

`desktop/main/updates.mjs` reads `release-win32-x64.json` from this repository's releases and hands
the candidate to `stageWindowsUpdate` in `desktop/runtime/windows.mjs`, which refuses it unless
`installer.file` is `nod-Setup-x64.exe` and `runtime.file` is `nod-Runtime-win32-x64.tar.gz`. Every
published release names those files `mute-Setup-x64.exe` and `mute-Runtime-win32-x64.tar.gz`, so the
staged update throws `The Mute update is invalid.`

The rename has to happen in one change with the packer and the Windows acceptance scripts:
`desktop/scripts/runtime-pack.mjs`, `desktop/scripts/release-tools.mjs`,
`desktop/scripts/check-windows.mjs`, `desktop/scripts/check-windows-startup.mjs`,
`desktop/scripts/check-windows-updates.mjs` and the fixtures in `desktop/test/settings.test.mjs` and
`desktop/test/runtime-assets.test.mjs` all still use the old names.

## The initiative layer's separate queue (design D2) - done

D2 landed as `245726742f656fffefc27ac97530deca7bf1e61a` (#842). It is kept here as the record of the
proof it owed, because the reason it was parked is the reason the proof is worth reading.

Initiative turns run on their own pg-boss queue, `initiative-drain`, beside `thread-drain`, and
`claimTurns(threadId, lane)` carries the lane in the SQL, so the owner's drain claims everything that
is not initiative work and the initiative drain claims only that. `drainThread` takes the lane, the
second worker runs at `localConcurrency: 1` and exists only when `MUTE_INITIATIVE` is on, and
`enqueueTurn` sends an initiative turn to that queue and refuses to enqueue one at all while the flag
is off.

**The proof, and where it runs.** `tests/initiative-queue-live.test.ts` runs in the `check-live` job,
where a real Postgres is available: two real pg-boss queues, two real workers at the product's
concurrency, an initiative job sent first and an owner job second, with the order the handlers ran
recorded and asserted - `['owner', 'initiative']`. It also drives `claimTurns` against real rows to
show neither lane can claim the other's turn. It is a live test rather than a shard test because a
test that skips every run would prove nothing, and the environment it needs already existed
(`tests/channel-stream-isolation.test.ts` runs the real worker against a real database).

**Still true after D2:** no timer enqueues an initiative turn. The sweep has a manual route and an
observe-only loop, `MUTE_INITIATIVE` is off unless it is set to exactly `1`, and the decision to run a
timer is the owner's.

## The open pull requests share no history with main

Every open pull request in this repository is unmergeable as it stands, and not because of a conflict
in a file. Measured on 2026-12-17 against main `68d2a5fd` with `git merge-base origin/main pull/<n>/head`:

- 20 open pull requests: #778, #776, #773, #763, #748, #741, #740, #739, #738, #737, #736, #735,
  #734, #733, #732, #729, #717, #663, #631, and #506 (on hold by decision).
- The merge base is **empty for all 20** - `git merge-base` prints nothing, so they share no ancestor
  with main at all. Each sits 2,611 to 3,194 commits ahead of main on a history main does not contain:
  the branches were cut from the upstream lineage, not from this main.
- Four of them were green on their own head - #778, #763, #729, #717 - which said the tests passed on
  that other history, not that the change applied here. All four have since been re-created off main
  and re-argued: #763 became #846 (merged `6d572c5d`), #778 became #848 (merged `b60d6bd6`), #729
  became #850 (merged `fde09444`), and #717 was parked because the red it reverts is gone (see its
  own entry below).

What this means in practice: no rebase and no merge can carry any of these in. Each one that is still
wanted has to be re-created as a fresh branch off current main carrying only its own change, with its
own test and its own measured sentence. The rule for that is not "port the diff": first prove the
premise still exists on main today, park it with the reason if it does not, and stop and say so if it
fights something merged since.

The other 16 stay parked: their premises are older than the four, and a diff nobody has re-argued is
not worth merging.

## #717, the per-call measurement revert - parked, because its red is gone

#717 is a revert: it deletes `src/shared/reply-timing.ts`, `src/shared/turn-scope.ts`,
`tests/call-line.test.ts`, `tests/reply-timing.test.ts` and 26 lines of `src/runtime/index.ts`
(+1/-337). Its reason was a red on main: "main went red on 8d91a887, the merge of #715. The failing
job is check-shard (1/3) ... on `tests/thread.test.ts:2428`: a message that arrives while another
waits to retry still answers in order, once each".

That premise is gone. Checked on main `68d2a5fd` on 2026-12-17: all four files exist, the test at
`tests/thread.test.ts:2434` exists and is named exactly as the revert describes, and main's shard jobs
run `tests/thread.test.ts` green on every head that night. Reverting now would delete working code to
fix a red that no longer exists.

It is parked here rather than merged or closed: the branch shares no ancestor with main, so it could
not be merged as it stands, and whoever still wants the measurement line backed out should re-argue it
against today's code instead of porting a revert of a December failure.
