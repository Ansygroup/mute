# Unknown read as safe

Every place in the tree where a value that was not read, not recognised, not parsed or not answered is turned into the reassuring answer: `ready`, `ok`, `true`, `none`, `pass`, an empty list, a zero, a swallowed catch that returns a default.

This is an inventory, not a repair list. Two of the entries were fixed in the change that added this file, one in #1922, and the rest are open. **An entry that names a fix names the pull request that carries it**: a document that cannot say which change fixed a thing is the same instrument as a regex that cannot match. **Two rows failed this in two different ways**: one named a real fix in the wrong pull request, and one named a fix in a pull request that was never opened. The second is the worse of the two, because a reader would go looking for it and never find it. Line numbers are from main `f1e229a7` on 2027-01-02, and each one was read at the line that decides the behaviour. An item enters this list only when that line has been read, never the line above it (see the withdrawal at the end, which is what that rule costs).

**What the list contains, counted.** Rank 1 has 7 entries, rank 2 has 4, and rank 3 has 6, one of which is the counter-example above rather than a defect. Rank 4 lists 13 sites as a family, each named with its file and line. So the list holds **29 sites and 30 rows**: 7 + 4 + 5 defect entries in the first three ranks, plus the 13 in the family, plus the counter-example counted once as an example. Counting that example as a site is how an earlier draft of this paragraph reached a total that did not add up.

## How the ranks work

| Rank | What a wrong answer costs                                                   |
| ---- | --------------------------------------------------------------------------- |
| 1    | A person believes a broken thing works, and acts on it.                     |
| 2    | A gate believes a broken thing works, and passes a change it should refuse. |
| 3    | A decision is made on a value that was never read.                          |
| 4    | Only a diagnostic is lost.                                                  |

Rank 3 is not "harmless": it is a decision that happens to be recoverable, or one whose wrongness shows up somewhere else first. Rank 4 is the only rank where nothing downstream moves.

## The counter-example that keeps this list honest

`src/server/free-tier/gateway.ts:1363-1365`:

```js
const ownerContent =
  typeof body.has_owner_content === 'boolean'
    ? body.has_owner_content
    : (options.ownerContent ?? true);
```

A request that does not say whether it carries owner content is treated as carrying it. That is a `?? true`, and it is the **cautious** direction: owner content is what keeps a request away from a provider that trains on it. So a `?? true` is only reassuring if you know which side of the decision `true` sits. Every entry below is listed because its default lands on the reassuring side, not because it is a default.

## Rank 1: a person believes a broken thing works

| Where                                       | From                                                                                                             | To                                      | What would be believed wrongly                                                                                                                    |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/frame/hear.ts:275-276`                 | any speech state not in `not_downloaded`, `downloading`, `failed`, including `undefined` and a state added later | `{state: 'ready'}`                      | The app stops asking for the model and tells the owner speech is here, on the strength of a value it did not recognise.                           |
| `desktop/main/system-certificates.mjs:9-11` | a system certificate whose bytes `X509Certificate` cannot parse                                                  | kept, and added to the default CA store | Every connection trusts a certificate nobody could inspect. **Fixed in #1922**: refused, named, and the app runs without it.                      |
| `src/server/local-files.ts:240`             | a caller that never states whether files are available                                                           | file tools that behave as available     | A deployment without file access answers as though it has it, and the failure surfaces later as a broken action rather than a missing capability. |
| `src/server/translator.ts:51`               | an engine that cannot answer whether it supports the request                                                     | routed to the local engine              | A translation goes to an engine that never said it could take it, instead of the model that can.                                                  |
| `src/server/integrations.ts:1582`           | a session that cannot answer whether the action is offered                                                       | `offered: true`                         | An integration is presented as offering an action it does not have.                                                                               |
| `src/server/proactivity.ts:1090`, `:1402`   | no model-availability answer                                                                                     | `true`                                  | Proactive work runs believing a model exists; the failure lands in the run, not in the check that should have stopped it.                         |
| `src/server/ledger.ts:717`                  | no active turn in scope                                                                                          | `automatic: true`                       | A turn the owner started is recorded as one the app started, in the record used to attribute work.                                                |

**Since this list was written.** `src/frame/hear.ts:275-276` is fixed in #1920, which landed before this document did: the mapper now answers `ready` only for the engine's own `ready`, and an unrecognised state is `unknown`, so the frame keeps asking. Two line numbers in the tables have moved by one line since `f1e229a7`, where this change or #1920 fixed the site itself.

## Rank 2: a gate believes a broken thing works

| Where                                            | From                                                           | To                                            | What would be believed wrongly                                                                                                                                                                                    |
| ------------------------------------------------ | -------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/first-run-voice.mjs:421`, `:432`        | a profile record the pattern does not match                    | `missing: it started and nothing was written` | A 906,476-byte profile on disk was reported as never written. The pattern was widened in #1916; the fallback arm remains, and it still turns an unparsed record into a definite statement about what the app did. |
| `scripts/lib/scheduling-verdict.d.mts`           | a hand-written declaration of the windows the checker computes | a shape that agrees with itself               | The declaration and the implementation can disagree, and only the implementation is ever run. This is how a wrong window passed review.                                                                           |
| `scripts/first-run-chat-windows.mjs:893`, `:896` | a failed or unparsable `/api/state` read                       | `llmReady: false`                             | Errs cautious, and is listed for its shape: the next reader cannot tell which direction a given `catch` errs without reading both sides.                                                                          |
| `scripts/first-run-local-model.mjs:145`          | a phase that was never observed                                | `'none'`                                      | A walk that looked in the wrong place reports that the app had no phase, which reads as a measurement rather than a miss.                                                                                         |

## Rank 3: a decision on a value that was never read

| Where                                                  | From                                                             | To                   | What would be believed wrongly                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------ | ---------------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/scheduling-verdict.mjs` (`schedulingVerdict`) | an option key the verdict does not know, including a misspelling | `sharedMs: 0`        | A confident `idle-alone`. **Fix proposed, no pull request yet**: the patch that refuses unknown keys went to main on 2027-01-02.                                                                                                                                                                                                                                      |
| `src/server/schedules.ts:1147`                         | a schedule row with no `enabled` flag                            | `enabled: true`      | A migration that drops the column turns every paused schedule back on.                                                                                                                                                                                                                                                                                                |
| `src/shared/film-studio.ts:197`                        | options that never mention subtitles                             | subtitles burned in  | An export gains a track the caller did not ask for.                                                                                                                                                                                                                                                                                                                   |
| `src/server/personal.ts:428`                           | no episode store, or a store that did not report                 | `complete: true`     | The record of what Mute did reports itself whole when nothing read it. **Corrected from rank 1, and fixed in this change.** It was ranked 1 on the assumption that a screen shows the field; `src/web/components/memory-episodes.tsx:27` reads only `episodes`, so nothing displays it. The fix corrects a field whose meaning is wrong, not a harm anyone was shown. |
| `src/server/personal.ts:427`                           | no episode store                                                 | `totalMatches: 0`    | An unread record is reported as an empty one. Same route as the `complete` fix above, left open.                                                                                                                                                                                                                                                                      |
| `src/server/free-tier/gateway.ts:1363-1365`            | a body with no `has_owner_content`                               | `ownerContent: true` | **The counter-example.** The decision is made on a value the request never carried, and lands on the cautious side, which is why it is here and not in rank 1.                                                                                                                                                                                                        |

## Rank 4: a diagnostic lost

A family of thirteen `?? 'none'` / `|| 'none'` interpolations. The line was read at each; the caller was not. Each reports a missing field as the word `none`, which reads as a measured absence:

`src/providers/pi/index.ts:1981`, `src/server/thread.ts:3842`, `src/server/request-log.ts:650`, `:840`, `:985`, `src/server/free-tier/gateway.ts:1377`, `:1398`, `:1446`, `:1688`, `src/server/free-tier/router.ts:214`, `src/server/craft-bridge.ts:141`, `src/server/code-graph-tool.ts:91`, `src/providers/typescript/code-graph-parser.ts:254`.

## Excluded, and why

The `catch { return null }` and `catch { return [] }` family in `src/server`: about fourteen sites, including `integrations.ts:912`, `versions.ts:67`, `vault.ts:614`, `:837`, `project-store.ts:17`, `:25`, `link-preview.ts:30`, `:99`, `:141`, `schedules.ts:953`, `ledger.ts:124`, `preferences.ts:81`, `thread.ts:4465`, `feedback-redaction.ts:295`.

Most of these mean "not found", and a caller that treats absence as absence is correct. Putting them in the ranks would need one caller read per site; a list that calls all fourteen defects would be the false-alarm kind and would make the rest of this document easier to dismiss. They were found by a grep for a `return null`/`[]` within two lines of a `catch`, so even the pairing is unconfirmed. That triage is open work, not a finding.

## Withdrawn: `desktop/main/main.mjs:3592-3597`

It was listed at rank 1 on 2027-01-02 with the claim that a failed status read makes the quit dialog say nothing is running. **That was an inference from a truncated read.** The read stopped at `dialog.showMessageBox({` and the message text is two lines below it:

```js
message: work.length ? 'Mute is still working.' : 'Mute could not check its current work.',
detail:  work.length ? `Restarting now stops ...` : 'Restarting now may stop a task in progress.',
buttons: ['Restart now', 'Later'], defaultId: 1, cancelId: 1,
```

The dialog already says it could not check, says a restart may stop a task, and defaults to Later. The `catch {}` at `:3597` and a non-ok response both land on that same cautious branch, which is correct for unknown. Withdrawn, and no patch was written for it.

It is kept here because it is the shape this document exists to catch: the instrument stopped short of the thing it was measuring and reported the answer anyway. Three defects this week had that shape, in three different instruments: a diff read as the file, a regex read as the line the writer emits, and a hand-written declaration read as the implementation. The rule that came out of it is at the top of this file.
