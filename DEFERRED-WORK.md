# Deferred work

Changes that are decided but not done yet, so they stay decisions rather than oversights.

## The two declarations that keep their detail in the request

`code_graph` and `project_memory` explain each of their actions inside the shipped declaration, and
neither has a `toolDetails` entry, so `mute tool code_graph` returns nothing today. The declaration
size test measured 28,314 against a cap of 28,000 on #1194; the 380 bytes that came back were three
places where the same thing was said twice, and these two were left alone because their prose is the
only place their rules live. Cutting it would have deleted the rules rather than relocating them.

The work: add `toolDetails.code_graph` and `toolDetails.project_memory` carrying the per-action
text, and cut both declarations to a line each. By the same arithmetic, that is about 700 characters
off the shipped total, and nothing leaves the product: the detail moves to where `mute tool {name}`
and the tool search return it. What it costs is that the model no longer sees which action does what
until it asks, so each one-line declaration has to keep the sentence that makes the tool choosable
in the first place.

The direction this points, and the reason it is written down rather than done: the request should
carry what the model needs to choose a tool, and the detail should live where a call fetches it.

## Remove the environment alias

The environment rename is done: the application, the Dockerfiles, `compose.yaml`,
`deployment/self-host/` and `scripts/start.mjs` read `MUTE_*`, and `src/server/env-namespace.mjs`
publishes the old `NOD_*` names under the new ones on the way in, with the new name winning when
both are set and one warning naming both. The alias is the only `NOD_` path left, and it goes one
release after the rename ships: delete `src/server/env-namespace.mjs`, its import in
`src/server/index.ts` and the inline copy in `desktop/main/main.mjs`, and drop the paragraphs that
describe it.

What still carries the upstream name:

- the identifiers: the `dev.mute.vault` Keychain item, the `mute-local-workspace` and `mute-browser`
  containers, the `mute://open` protocol, the `dev.mute.desktop` bundle id, the `nod` executable and
  the `muteBuild.*` package keys. Each breaks an existing install, data folder or registered
  protocol when it changes, so it needs its own change with a migration path.
- the Linux packages: `desktop/rpm/mute.spec` and `nod-linux-x64.rpm`, which the update feed still
  names, and the `io.mute.mute.*` Flatpak manifests beside the `io.mute.mute.*` ones, which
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

## The Windows in-app updater's asset names - done

The updater refused any candidate whose `installer.file` and `runtime.file` were not the upstream
`nod-Setup-x64.exe` and `nod-Runtime-win32-x64.tar.gz`, and no release here publishes those names, so
a staged update threw `The Mute update is invalid.` `desktop/main/updates.mjs` now asks for
`mute-Setup-x64.exe` and `mute-Runtime-win32-x64.tar.gz`, the names the packer writes, and
`desktop/test/windows-release-assets.test.mjs` keeps the upstream pair as the case it refuses.

It is kept here as the record of what the rename had to reach: the packer and the Windows acceptance
scripts had to move with the updater in one change. The entry above still stands, because the updater
refuses a build the publisher did not sign.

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

## The frame's live region waits for the browser provider to say what it knows

The frame has a live region and a `Live` primitive to put in it, and the frame does not claim the
region today: the aside stays empty. Empty is honest, and the two ways to fill it now are not - a
poll dressed as a push, or a derived label. This is what has to change first, and it is the browser
provider's work rather than the frame's.

The provider has exactly one push, `Computer.activity(threadId, signal)`, and every event in it is a
gesture: `pointer`, `click`, `drag`, `scroll`, `typing`, `key`, and a bare `{ type: 'navigate', at }`
with no url and no title (`src/ports/computer.ts:183`, `src/shared/browser-live.ts:35`). There is no
event carrying the page, and none carrying screen state.

Screen state is an ask. `screenStatus` is a cheap synchronous read of a map the provider only updates
inside `capture()` (`src/providers/agent-browser/index.ts:2615`) and `lastKnownScreen()` (`:2623`),
and there is no emitter anywhere in that provider.

Which browser is current is not the provider's statement at all. `readCurrentBrowser()`
(`src/server/app.ts:1192`) is a query over turns joined to `turn_events` rows whose summary is
`browser`, ordered by last activity. That is the same class of derived label the live region was told
to stop reading, one layer down.

The unblock, in order. The provider grows `{ type: 'page', url, title, at }` on navigation and
`{ type: 'screen', state, capturedAt }` when its own status changes, or a
`subscribe(id, listener)` that returns an unsubscribe. Then the server keeps one iterator open for the
thread's browser while a browser turn runs and republishes one fact on `/api/events`, rather than
reading it on a timer. Then the frame's seam adds that fact to its event union. Then the live region
renders `Live` only when the fact says live and a frame came with it. And "which browser" comes from
the turn's own session, not from the most-recent-tool-call query.

Until then the region stays empty, and a page that wants to claim it has to find this entry first.

## The spoken voice, set by asking

The Settings page lets the owner pick the voice Mute speaks in, and the choice is a stored
preference (`speechVoice`), so the page and the server agree on it. Asking in chat cannot change it:
the memory tool's guidance does not name `speechVoice`, and even if it did, the agent has no list of
voices to choose from, so a name it invented would be refused by the preference's own validator.

What the change needs: the speech catalog (`speech.voices`, the same list `/api/speech` returns)
available to the personal service that answers `notification_preferences_get`, so a read can name
the voices that exist; `speechVoice` added to the guidance beside `speechReply`; and a decision
about the request budget, because that list is longer than the rest of the preferences put
together. Not started, deliberately: it is larger than the rest of the settings lane combined.

The standard this page is held to, which is why the gap above is written down rather than left to be
noticed: a settings page is the one place where a wrong control costs the owner trust in every other
control. If a switch there does nothing, they stop believing the ones that do. So the bar is not
"it writes to a store"; it is "pressing it changes the thing it says it changes, and pressing it back
changes it back".

## One route per script, not two

`scripts/lib` now has two ways to be typed, and a file may be on both or neither. The first is
`tsconfig.scripts.json`, which puts `checkJs` over the whole directory and runs inside `pnpm run
check`; it found eight untyped parameters in `scripts/lib/first-run-outcome.mjs` the first time the
directory entered a checker. The second is a hand-written declaration beside the module
(`browser-driver.d.mts`, `first-run-keyless.d.mts`, `local-model-answer.d.mts`), which types only
the surface the tests import and leaves the rest of the file unchecked - which is why those three
are silent under `check:scripts` and the ones without a declaration are not.

The work: pick one route. The declaration files exist because their modules were written before
`check:scripts` existed, and a module that is fully checked does not need a hand-written surface
that can drift from it. Either delete a declaration once its module is under `checkJs`, or move a
module out of the program and keep the declaration, but not both for one file.

Not fixed in the change that found it: that change typed one module so the release gate is read by
a checker, and widening it into a routing decision would have hidden the one-line question under a
larger one.
