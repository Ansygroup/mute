# Known issues

Failures we have seen, with the exact text and the measurements that go with them, so a sighting is recognised in a second instead of being diagnosed from the start. Every entry says what was measured and what was not.

## A test file's process dies at startup on Node 24.22.3

**Fingerprint.** The runner prints a native assertion before the file's own output, and the file is reported failed with no named subtest:

```
node[5911]: void node::InternalCallbackScope::Close() at ../src/api/callback.cc:165
#  Assertion failed: (env_->execution_async_id()) == (0)
```

followed by `✖ tests/local-voice.test.ts (1776.295382ms)`. The file's duration covers about 180 ms of loading and setup, not a test.

**Seen.** Twice, both on a GitHub runner with Node **24.22.3**: job `148698743627` (`check-shard (3/3)` for `8f8c3b596`) and job `148700701599` (`check-shard (3/3)` for `25895d1b`). The first occurrence crashed the same file on a different pull request, so it is not tied to one change.

**What was measured on 2026-12-09, and what was not.**

| Condition                                                                                          | Result                                                                                                                                             |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node 24.22.3, `tests/local-voice.test.ts` alone, 30 runs                                           | 0 crashes                                                                                                                                          |
| Node 24.11.0, same file, 30 runs                                                                   | 0 crashes                                                                                                                                          |
| Node 24.22.3, `tests/local-voice-runtime.test.ts` alone, 15 runs                                   | 0 crashes                                                                                                                                          |
| Node 24.22.3, both files with `--test-concurrency=1 --test-timeout=120000`, 10 runs                | 0 crashes                                                                                                                                          |
| Node 24.22.3, the whole `check-shard 3` file list at `25895d1b` (84 files, the same flags CI uses) | 0 crashes; 638 tests passed, 1 unrelated failure (`a browser that will not close is killed with its process groups`, no browser in that container) |

**Not established.** The cause. The assertion is Node's, raised while a scope closes with an async callback still pending, so it points at a handle that outlives the test rather than at a test. Nothing here reproduces it, so no fix is claimed and no Node version is pinned for it.

**Root candidate found on 2026-12-11, with the fix.** `tests/local-voice.test.ts` kills a local binary that never finishes on its own. The killed shell left its `sleep` grandchild holding the three pipes, so the file's own process stayed alive about 30 s after its last test, with four `PipeWrap` handles still open, and the runner tore that process down inside that window. Measured on one machine, three runs each: the file took 30,306 / 30,298 / 30,316 ms before and 525 / 536 / 520 ms after the provider started releasing the pipes when a run settles. The assertion is Node's, and the window it fires in is ours; whether that window is the whole cause cannot be claimed from here, because it was never reproduced on a runner. `tests/local-voice.test.ts` now fails if a cancelled run leaves a pipe open.

**If it happens again.** Open the shard's job log and take the file the runner names plus the timestamps of the assertion and the file's start. Do not retry it away and do not pin the Node version: a green run from either would hide the cause instead of finding it. The shard file list is size-balanced (`scripts/test-shard.ts`), so it moves when a test file's size changes; regenerate the list from the commit that failed before trying to reproduce it.

## A queued turn's drain job is gone between two statements on the same thread

**Fingerprint.** The shard reports `tests/thread.test.ts` and its parent test, not the subtest:

```
✖ one thread runs every turn in order on the same session and workspace (58165.478132ms)
  failureType: 'subtestsFailed'
  error: '1 subtest failed'
```

and inside it the failing subtest is `a queued turn with no drain job runs after the queued-turn sweep`:

```
✖ a queued turn with no drain job runs after the queued-turn sweep (222.130062ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  1 !== 0
```

The subtest deletes the `thread-drain` job for the active thread from the `pgsql` boss schema, inserts a `queued` turn for that thread, and then asserts a `thread-drain` job for that thread exists again after the sweep. The `1 !== 0` is a job that was already there when the count was expected to be zero, or a second job where one was expected.

**Seen.** Once in a job I read: job `149731903777` (`check-shard (1/3)`, run `48710270648`, head `7da2fd83`), 2026-12-11, in a shard whose other 957 tests passed. The same shard passed on `85068e02` and again on `b961dd2c` in the runs after it.

**What was measured on 2026-12-11, and what was not.**

| Condition                           | Result                                                                     |
| ----------------------------------- | -------------------------------------------------------------------------- |
| The same shard on `85068e02` (main) | green, no thread failure                                                   |
| The same shard on `b961dd2c`        | green, no thread failure                                                   |
| The failing job's own log           | the assertion only, no query text, no timing of the sweep that produced it |

**Not established.** The cause. The subtest drives the queue through the real job table, so a sweep that runs between its delete and its insert, or a drain that claims the turn it just inserted, both produce this shape, and the log does not say which. Nothing here reproduces it, so no fix is claimed.

**If it happens again.** Take the job id and the shard, and whether the failure landed on `tests/thread.test.ts:5367` or on the parent at `:67` only. Do not retry it away: the two green runs above are the evidence that it is intermittent, and a third green run would not add to that.

## A shard 3 test fails intermittently on a test that passes alone

**Fingerprint.** One test in `check-shard (3/3)` fails, and the test it picks changes from run to run. The same test passes when it is run on its own and passes when its whole file is run on its own.

**Seen.** Three runs on main: `48602446731` failed at `tests/free-tier-gateway.test.ts:555`, and `48584076925` and `48578944523` failed at `tests/approvals-application-cases.ts:119`. One run on `60c8a3dc` (pull request #650) failed at `tests/accounts.test.ts:2631` with `AssertionError: 4111`, a privacy assertion that a delivered model trace does not contain a card number. In the two main runs above that reached it, that same test passed (`✔ 437.065202ms`, `✔ 441.541788ms`).

**What was measured.**

| Condition                                                                                                | Result                                       |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `tests/accounts.test.ts` trace test alone on `d611c7cb`, 20 runs                                         | 20 passed                                    |
| same test alone on `60c8a3dc`, 20 runs                                                                   | 20 passed                                    |
| `tests/accounts.test.ts` whole file on `d611c7cb`, `CI_TIMEOUT_MULT=3`                                   | 160 passed, 0 failed, 11.8 s                 |
| probe over the shard's file list: `process.env` and `Object.keys(globalThis)` before and after each file | no file changed a variable or added a global |

The shard runs its files in **one** Node process, one after another: the `check-shard` job in `.github/workflows/check.yml` runs `tsx --test --test-concurrency=1 ... $files`, and `$files` is the manifest from `tsx scripts/test-shard.ts --shard N --shards 3 --manifest` (99 files for shard 3 at `4979c29f`). Module state therefore survives from file to file, which is the one structural difference between the shard and a single-file run.

**Not established.** The cause. Four hypotheses stay open and unproven: module-level caches or stores reused by a later file; a timer or background promise started by one file that fires during a later one; a server or socket left listening that a later file reaches; order-dependent fixture or database state. The open-handle comparison in the probe was dropped as evidence because every file shows the runner's own `ChildProcess,Socket` afterwards.

**If it happens again.** Record the file and the assertion message, then check whether that test passes alone and whether its whole file passes alone. Do not retry it away, and do not treat one green run as a fix: the failing test changes between runs.

## The craft bridge's tool allowlist is a filter, not a barrier

**What it is.** `src/server/craft-bridge.ts` keeps a list of craft-anything tools (`craftBridgeTools`) and `discovered-connections.ts` filters what the model is offered through it. That filter runs inside Mute, in the same process as the model: it decides what the model is shown, and it cannot stop anything that reaches the bridge another way.

**What the bridge itself offers.** The bridge is `craft-anything-cli mcp` published on loopback by `supergateway`. Since the command runs with `--restricted --allow-web` and without `--all-tools`, `--allow-run` or `--allow-capture`, the server does not offer a tool that runs code or changes the device, so the allowlist is the second gate rather than the only one.

**Measured on 2026-12-11**, `node scripts/check-craft-bridge.mjs`, which starts the real bridge and reads the machine's own listening table:

```
LISTEN 0      511        127.0.0.1:8420      0.0.0.0:*    users:(("MainThread",pid=1028,fd=21))
```

The initialize call from this machine returned `loopback=200`, and the same call to the machine's own non-loopback address returned `other-iface=000`, so nothing off this machine can reach the port. That is the network boundary; the allowlist above it is not one.

**What it does not cover.** Any process already running as this user on this machine can connect to `127.0.0.1:8420/mcp` and use whatever the bridge offers, without passing through `craftToolAllowed`. Treat the allowlist as a guard against the model choosing the wrong tool, not as a sandbox.

**The CLI's help and its behaviour disagree.** `craft-anything-cli mcp --help` says `--allow-web` turns on web tools (`web_site_open`) in restricted mode. Measured on 2026-12-11 with `supergateway@4.4.0`: `web_site_open` did not appear in a restricted bridge until the `browser` toolset was enabled at run time with `enable_toolset`, and that same call also brought back `web_page_screenshot_take`, `web_pixels_compare`, `runtime_captures_compare`, `web_site_close` and `web_walkthrough_check`. Treat the flag as a request, not a promise, and check the tool list the server actually returns.

## Live transcription runs about 3.6 times slower than realtime on one core

**Fingerprint.** The transcript of a short utterance arrives long after the speaker stopped: the live session's first transcript for a 6.864 s line came 25,554 ms after the audio started, and the session reported a 1,376 ms lag behind the last chunk. The translation after it finished at 27,846 ms. The same shape appears when `whisper-cli` is run by hand on the same clip: `whisper_print_timings: total time = 24988.57 ms` for 6.864 s of audio.

**Seen.** On 2026-12-11, with `whisper-cli` built from source and `ggml-tiny.bin` (77,691,713 bytes) on a machine with **one** core (`nproc` = 1), against a clip generated by a local text-to-speech voice, not a person.

**What was measured.** `whisper-cli -m ggml-tiny.bin -f en16.wav -l en -t N`, one run per row, the same 6.864 s clip:

| threads | total        | encode       | decode      | multiple of realtime |
| ------- | ------------ | ------------ | ----------- | -------------------- |
| 1       | 24,988.57 ms | 20,582.24 ms | 4,157.77 ms | 3.64x                |
| 2       | 25,311.02 ms | 20,853.80 ms | 4,210.92 ms | 3.69x                |
| 4       | 25,335.54 ms | 20,828.72 ms | 4,255.60 ms | 3.69x                |

`ggml-base.bin` (147,951,465 bytes) on the same clip and one thread took 58,910.36 ms (encode 50,827.95 ms, decode 7,743.41 ms), 8.58x realtime. Encode is 82% of the time in every row, so the cost is the encoder, not the decoding steps (36.8 ms each, 113 steps).

**Not established.** Anything about a four-core server: the 2- and 4-thread rows above measure oversubscription on one core, not a 4 vCPU machine, and the number for one needs a 4-core machine to measure. Nothing here covers a human speaker (the clip is a generated voice) or an ARM machine. The browser path was measured separately: `SpeechRecognition` reports en-US as available and `processLocally` as `downloadable`, while ar-SA and ar-EG are available only with the network, which sends the audio to Google's servers, so that path is not a default for Arabic.

**If it happens again.** Take the clip's duration and the `total time` line, and divide: anything above 1.0 is slower than realtime. Record the core count next to it, because the thread count alone says nothing on a machine with fewer cores than threads.

## Setup finishes without a model provider, on purpose

**Intended, not a defect.** A first run with no provider used to stop at the last step: `PATCH /api/account` answered `409` with "Connect an AI provider before finishing setup", so the only way into the app was to edit the database. Finishing setup no longer needs a provider.

**What a person sees.** The chat page opens with a composer and a line above it: "Choose a model to start chatting", "No eligible provider yet… add it in Settings > Models, then pick the model it offers", and one button, "Open Settings > Models". A message typed there stays in the composer and is not sent.

**What still refuses.** Anything that needs a model still refuses on its own: a message that would call one fails with "Mute could not write this message because no model is selected" rather than running without a model.

**Measured on 2026-12-11** in headless Chrome against a fresh data root and a new database, with no hand edit: Welcome, skip email, the about steps, skip the provider, skip notifications, Join, Start chatting reaches the chat page, and the no-provider line and button are on it.

**Not covered.** Whether a message typed with no provider should say so at the moment it is refused is still open; in that run the text simply stayed in the composer.

## A Word file with headings reads back as an index, not as its first 4,000 characters

**Intended, not a defect.** Recorded because it reads like a truncation the first time it is seen.

**What you see.** `workspace_read` on a `.docx` that has headings returns `sectionsSent: []`, every heading in `sectionsOmitted`, and an `excerpt` that is the document's opening block plus one line per section: its heading and the first 120 characters. The section bodies are not in it.

**Why.** No section text is sent for a section the request did not name, so a request that names none gets the index and reads a section when it needs one. A Word file's Heading 1-6 paragraphs are `## ` sections now, so this applies to `.docx` as well; before that, a Word file had no sections and the same read returned its first 4,000 characters as text.

**How to get a section.** `workspace_read {path, section: "Experience"}` returns that section in full, not cut to fit: a named section has no budget.

**Measured on 2026-12-11** against `tests/fixtures/long.docx` (9,957 characters, sections Term, Payment, Termination, Appendix). A whole-file read returned the index, all four headings in `sectionsOmitted`, and an excerpt of 4,000 characters. Reading `Appendix` by name returned that section whole, including a marker that sits past character 4,000 of the document. `tests/workspace-read-docx-sections.test.ts` holds both.

**Still a limit, and not intended.** A file with no headings, Word or PDF, is read as its first 4,000 characters, and there is no way to ask for the next part: the tool takes `{path, request?, section?}` and no offset. `tests/fixtures/headingless.docx` (7,680 characters) reads as its first 4,000 and says so in `note`.

## The browser, not the interface, is what a 2 GB machine cannot carry

**Fingerprint.** The chat page answers quickly and the machine still cannot hold the app: the server idles at about 280 MB and a single Chrome tab costs about 1.2 GB. On a 1,993 MB machine the two together are about 1.49 GB, so the ceiling is the browser, not the server and not the page.

**Seen.** Measured on 2026-12-11 between 10:20 and 10:42 EET by the browser measurement agent, on main `23d528a`, production build, Node 24.11.0, one vCPU AMD EPYC 9655 with 1,993 MB RAM, Chrome 157 headless, local Postgres 16.16, fresh data root. The numbers below are that agent's; they were not re-measured here.

| Metric                                                  | Value                                              |
| ------------------------------------------------------- | -------------------------------------------------- |
| Server boot to "Mute is ready"                          | 3,151 ms                                           |
| First paint (chat page, cold profile)                   | 280 ms                                             |
| LCP                                                     | 892 ms                                             |
| First interactive (composer present and accepting text) | 703 ms                                             |
| Page transfer                                           | 2.67 MB over 65 requests, 2.19 MB of it JavaScript |
| Server idle RSS after 5 quiet minutes                   | 284,028 KB, CPU 0.8%                               |
| Server RSS during UI work                               | 281,296 KB (flat)                                  |
| Chrome RSS, one tab                                     | 1,240,932 KB over 11 processes                     |
| Console errors                                          | one per page: `404 /api/transcription/status`      |
| Server errors                                           | one: `task_container_sweep_failed`                 |

The interface is not the weight: the largest single script is tiptap at 481 KB and `index.css` is 368 KB, which is worth a second look but does not explain 1.2 GB.

**What it does not cover.** No model provider was configured, so first token, total task time, five-worker behaviour and memory during a real task were not measured at all. A headless Chrome is not a person's Chrome with extensions.

**If it happens again.** Read the server's RSS after five quiet minutes, then Chrome's RSS with one tab open, and compare the sum against the machine's memory. A server figure that stays near 280 MB while the machine dies points at the browser, not at the server.

## The linter in `node_modules` can be older than the one CI pins

**Fingerprint.** `oxlint` reports no errors on a change that then fails `fast` with a rule error, and the same files pass again when the pinned version is run by hand.

**Seen on 2026-12-11.** `package.json` pins `oxlint` at `1.96.0`, and `node_modules/.bin/oxlint --version` reported `1.94.0`. Running the local binary over the whole repository said `Found 0 warnings and 0 errors`, while CI's `pnpm run lint` failed on `capitalized-comments`, which the newer version applies to every line of a wrapped comment rather than the first one. Two pushes to one pull request were spent on the same rule before the difference was found.

**What to run instead.** `npx oxlint@1.96.0` with no file arguments, from the repository root, which is what `pnpm run lint` does in CI; the local binary is only the pinned version when the install is current. Run `pnpm install` after a version change, and check `--version` when a lint result disagrees with CI.

**Not covered.** Whether a file list passed on the command line changes which rules apply; the runs above used no arguments, as CI does.

## Eleven approvals tests failed on main once, and have not since

**Fingerprint.** Two shards of the same push fail together, and every failure carries the same assertion:

```
AssertionError: The turn ended with an empty reply: nothing reached the owner.
The reply failed and your message was not answered. Send it again.
```

All of them in `tests/approvals-application-cases.ts`, in tests that ask for an approval and then wait for the reply.

**Seen once.** Run **48578944523** on main `0609df32479c81a63f73c0bd0723aa947d9124a2` (push, 2026-12-10, jobs started 15:20:54Z). `check-shard (1/3)` (job 149267680567) failed five tests and `check-shard (3/3)` (job 149267680444) failed six; `check-shard (2/3)`, `catalog`, `fast`, `compose` and `audio` passed. The suites that failed took 42,273 ms, 29,239 ms and 27,390 ms.

**What was measured on 2026-12-11, and what was not.** `tests/approvals.test.ts` was run on a later main with a local Postgres 16 on one core:

| Condition                                              | Result                                    |
| ------------------------------------------------------ | ----------------------------------------- |
| One run, nothing else on the machine                   | 130 pass, 0 fail, 13.5 s                  |
| One run with four CPU loops saturating the single core | 130 pass, 0 fail, 44.98 s                 |
| Twenty consecutive runs                                | 130 pass each, 0 fail, about 33 s per run |

The CI shards run on separate runners with `--test-concurrency=1` inside each shard, so the failing tests were not competing with each other in one job. The environment difference left standing is Postgres 17 in a container in CI against Postgres 16 here, plus whatever load a shared runner carries.

**What this does and does not establish.** It does not establish that the code is sound, and it does not establish that the guard is broken. What the failure itself shows is that the guard works: a turn that ended with nothing reached the owner became a visible error instead of a silent empty reply. Why the turns ended that way on that runner is still unknown.

**If it happens again.** Take the run id, the shard job ids and the failing test names, and compare the suite durations against the table above before concluding anything about the guard.

## Choosing the free provider leaves the chat saying there is no provider

**Fingerprint.** On a fresh data root, the provider step offers "Free, no key needed". Choosing it and continuing finishes setup, and the chat page then shows "Choose a model to start chatting" and "No eligible provider yet. A free Groq key is enough to start…", with a message typed there staying in the composer.

**Seen on 2026-12-11**, in headless Chrome against a fresh data root and a new database, no hand edit: Welcome, skip email, the about steps, **Free, no key needed**, Continue, skip notifications, Join, Start chatting. The chat page carried the no-provider block and no assistant answered the message that was typed.

**Why the code does this.** The free choice is interface state only: the button runs `setPicked(undefined); setFree(true)` (`src/web/pages/onboarding/steps/brain.tsx:682-694`), and its only effect is that `modelStepContinue({ connected, free })` enables Continue. No request is made and no `model_connections` row is written. The free tier is a fallback used at request time (`src/server/free-tier/fallback.ts`), and `freeTierDefaultModel` (`src/server/models.ts:1019`) only picks a default for a connection that already exists. The chat's readiness flag is `llmReady: adapters.model.configured` (`src/server/composition.ts:3454`), which the free choice never changes.

**Why it matters.** The keyless option is the path a person without any key takes first, and it ends on a screen that tells them they have no provider.

**What was not measured.** Whether the free tier would answer a turn if the chat let one start; the message never left the composer, so no provider was called and no time was measured.

**If it happens again.** Open a fresh data root, pick "Free, no key needed", finish setup, and read the chat page. If it shows the no-provider block, this is the same path.

**Fixed on 2026-12-11.** The choice is now stored in `account_settings.free_tier` (#689), read when the model service loads (#690) and reloaded when it changes (#691), so `llmReady` follows it; the chat's empty state offers the choice and says where the words go (#692), and Settings > Models shows and clears it (#693). The fingerprint above is kept as it was seen: a build before those changes still behaves that way.

## A connection stored without a credential never becomes selectable

**Fingerprint.** A `model_connections` row with `status = 'connected'` and no credential cannot be selected: `service.select(...)` answers "Choose an available model and effort" (`src/server/models.ts:1699`) before any request is prepared.

**Seen on 2026-12-11**, while writing the test that was meant to prove a normal connection still needs a credential. The row was inserted directly with `managed = false` and one model, and `select` refused it.

**Why it matters for the free-tier work.** The case "a stored connection without a credential refuses to prepare a request" cannot be reached that way, because the service never gets that far. The reachable version is: a connection with a working credential is selected first, the credential is then removed, and the next request refuses.

**Not established.** Whether the refusal message is the right one for a person whose key was deleted, and what the Settings page shows in that state; neither was measured.

**If it happens again.** Insert such a row, select it, and read the error. If it is "Choose an available model and effort", this is the same path.

## Choosing the free tier sends the text of a turn to a shared service outside the machine

**What it is.** The free tier is the one path that answers without a key of the owner's own. Its connection is built in memory by `freeTierRow()` in `src/server/models.ts`: provider `compatible`, endpoint `https://text.pollinations.ai/openai`, model `openai-fast`, and a fixed placeholder credential (`free-tier-no-key`) that is never stored, never logged and never shown. The row exists only while the choice is stored and the owner has no connection of his own.

**What leaves the machine.** The text of the turn, sent as the prompt to that endpoint. This entry claims nothing beyond that: the request is the app's own model request, so what the service receives is what a turn sends, and the prompt budget for that endpoint is 16,000 characters (`src/server/free-tier/providers.ts`).

**What is not recorded.** `src/server/free-tier/providers.ts` lists pollinations with `trainingPolicy: 'unknown'` and says the anonymous tier's terms are not recorded there. So this entry does not claim the provider does, or does not, train on what it receives, and it does not claim what the provider logs or keeps.

**What keeps turns in.** A key of the owner's own. The free row is only used when there is no connection of his (`rows.length === 0`), so adding one sends turns to the provider he chose instead.

**How to stop it.** Settings > Models shows the stored choice as `Free endpoint`, names the service in the row, and `Turn off` clears it through `PATCH /api/account` with `freeTier: false`. The row disappears on the next reload. The chat's empty state offers the same choice as `Use the free endpoint` and says where the words go before it is pressed.

**Measured on 2026-12-11.** With `free_tier = true` stored and no connection: `service.configured` true, `current.provider` `compatible`, `current.name` `openai-fast`, `view().freeTier` true (`tests/free-tier-wiring.test.ts`, 4 tests, 4 pass). In headless Chrome against a fresh database the models page rendered the row with its note naming `text.pollinations.ai`; `account_settings.free_tier` read `f` after `Turn off` and `t` after `Use the free endpoint`; no `model_connections` row was written at any point.

**What was not measured.** Whether a full answer comes back through that endpoint in this build, and how long it takes. The free tier's own pacing is recorded from its documentation in `src/server/free-tier/providers.ts`, not measured here.

## The shared free tier refuses its own published model names

**What it is.** `https://text.pollinations.ai/models` publishes exactly one model, `openai-fast`, with `openai` among its aliases. On 2026-12-21 that endpoint stopped answering for both names within the hour, and a fresh install's first message got the busy line instead of an answer.

**Measured on 2026-12-21, from this machine, same body and headers every time** (`{"model":"<name>","messages":[{"role":"user","content":"Reply with one word: ready"}],"max_tokens":16}`):

| Time (UTC) | Model asked for                              | Answer                                                                                                                 |
| ---------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 03:14      | `openai`                                     | 200 in 0.37s, `gpt-6-luna-classic`, content `ready`                                                                    |
| 03:16      | `openai`                                     | 200, same shape                                                                                                        |
| 04:11      | `openai`                                     | 400 `Invalid model or alias: "openai/gpt-6-luna:classic". Must be a valid model name or alias.` (three times in a row) |
| 04:11      | `openai-fast`                                | 400, same message                                                                                                      |
| 04:11      | `openai`, `stream: true`, one system message | no answer at all: 0 bytes in 40s, request timed out here                                                               |

The provider's model list did not change across those times: it still names `openai-fast` and still lists `openai` as an alias, so a name on that list is not proof the name answers. The app's own first-run check, on a clean Windows install of 0.10.15 and again of 0.10.16, typed its message 19 seconds after the runtime was ready and got the busy line 28 seconds later both times (runs 50713587216 and 50725434651).

**What the owner sees.** `Every provider Mute can use is busy this minute. That clears on its own, so this is temporary, not a fault: send the message again in a minute. The reply failed and your message was not answered. Send it again.` For a provider refusing its own model name that sentence is generous: the busy line promises a wait that may not end.

**What to do when it happens.** Send again once. If it repeats, the shared tier is not usable at that moment and the answer is a key of the owner's own: Settings > Models, a provider row, the key pasted there, which also keeps the words on the machine of whoever serves it. The free tier is chosen only while no connection of the owner's exists (`rows.length === 0` in `src/server/models.ts`), so adding one takes over on the next turn with nothing else to switch.

**Not established.** Which alias will answer tomorrow, whether the 400 is a rollout in progress or a permanent rename, and why a streaming request with a system message hung rather than refusing. Nothing here claims the provider is down for everyone; it was measured from one machine and from GitHub's Windows runners.
